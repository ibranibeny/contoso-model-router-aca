// Scenario 1: Azure API Management (Basic v2) as the AI gateway in front of Microsoft Foundry and the self-hosted Qwen.
//   - Callers: Microsoft Entra tokens from allowed managed identities only (validate-azure-ad-token). No keys.
//   - To Foundry: the gateway's system-assigned identity (authentication-managed-identity).
//   - Token limits and token metrics per caller (llm-token-limit, llm-emit-token-metric -> Application Insights).
param name string
param location string
param tags object
param publisherEmail string
param foundryName string
param mediaName string
param appInsightsName string
param chatClientId string
param ciClientId string
param qwenBaseUrl string
param qwenModel string
@secure()
param qwenGateKey string

var openAiUserRole = '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd' // Cognitive Services OpenAI User
var cogUserRole = 'a97b65f3-24c7-4388-baec-2e87135dc908' // Cognitive Services User
var emptyGuid = '00000000-0000-0000-0000-000000000000'

resource foundry 'Microsoft.CognitiveServices/accounts@2025-06-01' existing = {
  name: foundryName
}

resource media 'Microsoft.CognitiveServices/accounts@2025-06-01' existing = {
  name: mediaName
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' existing = {
  name: appInsightsName
}

resource apim 'Microsoft.ApiManagement/service@2024-05-01' = {
  name: name
  location: location
  tags: tags
  sku: {
    name: 'BasicV2'
    capacity: 1
  }
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    publisherEmail: publisherEmail
    publisherName: 'Contoso AI platform'
  }
}

resource roleOpenAi 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(foundry.id, apim.id, openAiUserRole)
  scope: foundry
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', openAiUserRole)
    principalId: apim.identity.principalId
    principalType: 'ServicePrincipal'
    description: 'API Management calls the model router, GPT and Grok deployments.'
  }
}

resource roleFoundryUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(foundry.id, apim.id, cogUserRole)
  scope: foundry
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', cogUserRole)
    principalId: apim.identity.principalId
    principalType: 'ServicePrincipal'
    description: 'API Management reads the deployments (routing mode and subset) for GET /ai/info.'
  }
}

resource roleMediaUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(media.id, apim.id, cogUserRole)
  scope: media
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', cogUserRole)
    principalId: apim.identity.principalId
    principalType: 'ServicePrincipal'
    description: 'API Management calls the MAI image deployments.'
  }
}

var plainValues = [
  {
    name: 'tenant-id'
    value: tenant().tenantId
  }
  {
    name: 'chat-client-id'
    value: empty(chatClientId) ? emptyGuid : chatClientId
  }
  {
    name: 'ci-client-id'
    value: empty(ciClientId) ? emptyGuid : ciClientId
  }
  {
    name: 'foundry-arm-id'
    value: foundry.id
  }
  {
    name: 'media-arm-id'
    value: media.id
  }
  {
    name: 'qwen-model'
    value: qwenModel
  }
]

resource namedValues 'Microsoft.ApiManagement/service/namedValues@2024-05-01' = [for v in plainValues: {
  parent: apim
  name: v.name
  properties: {
    displayName: v.name
    value: v.value
    secret: false
  }
}]

resource gateKey 'Microsoft.ApiManagement/service/namedValues@2024-05-01' = {
  parent: apim
  name: 'qwen-gate-key'
  properties: {
    displayName: 'qwen-gate-key'
    value: qwenGateKey
    secret: true
  }
}

resource appInsightsConnection 'Microsoft.ApiManagement/service/namedValues@2024-05-01' = {
  parent: apim
  name: 'appi-connection'
  properties: {
    displayName: 'appi-connection'
    value: appInsights.properties.ConnectionString
    secret: true
  }
}

resource backendFoundry 'Microsoft.ApiManagement/service/backends@2024-05-01' = {
  parent: apim
  name: 'foundry-openai'
  properties: {
    url: 'https://${foundryName}.openai.azure.com/openai/v1'
    protocol: 'http'
    description: 'Microsoft Foundry, OpenAI v1 API: model router deployments, GPT and Grok'
  }
}

resource backendMai 'Microsoft.ApiManagement/service/backends@2024-05-01' = {
  parent: apim
  name: 'foundry-mai'
  properties: {
    url: 'https://${mediaName}.services.ai.azure.com/mai/v1'
    protocol: 'http'
    description: 'Microsoft Foundry, MAI image models'
  }
}

resource backendQwen 'Microsoft.ApiManagement/service/backends@2024-05-01' = {
  parent: apim
  name: 'qwen'
  properties: {
    url: empty(qwenBaseUrl) ? 'https://qwen.invalid/v1' : qwenBaseUrl
    protocol: 'http'
    description: 'Qwen on Azure Container Apps (Ollama, OpenAI-compatible API) behind the gate key'
  }
}

resource api 'Microsoft.ApiManagement/service/apis@2024-05-01' = {
  parent: apim
  name: 'ai'
  properties: {
    displayName: 'Contoso AI models'
    description: 'Model router (Balanced, Quality, Cost), GPT, Grok, Qwen and MAI image for Contoso AI Chat'
    path: 'ai'
    protocols: [
      'https'
    ]
    subscriptionRequired: false
    serviceUrl: 'https://${foundryName}.openai.azure.com/openai/v1'
  }
}

resource apiPolicy 'Microsoft.ApiManagement/service/apis/policies@2024-05-01' = {
  parent: api
  name: 'policy'
  properties: {
    format: 'rawxml'
    value: loadTextContent('../policies/api-ai.xml')
  }
  dependsOn: [
    namedValues
  ]
}

resource opChat 'Microsoft.ApiManagement/service/apis/operations@2024-05-01' = {
  parent: api
  name: 'chat'
  properties: {
    displayName: 'Chat completion (model router, GPT, Grok, Qwen)'
    method: 'POST'
    urlTemplate: '/chat'
  }
}

resource opChatPolicy 'Microsoft.ApiManagement/service/apis/operations/policies@2024-05-01' = {
  parent: opChat
  name: 'policy'
  properties: {
    format: 'rawxml'
    value: loadTextContent('../policies/op-chat.xml')
  }
  dependsOn: [
    namedValues
    gateKey
    backendFoundry
    backendQwen
    apiPolicy
  ]
}

resource opImage 'Microsoft.ApiManagement/service/apis/operations@2024-05-01' = {
  parent: api
  name: 'image'
  properties: {
    displayName: 'Generate an image (MAI-Image)'
    method: 'POST'
    urlTemplate: '/image'
  }
}

resource opImagePolicy 'Microsoft.ApiManagement/service/apis/operations/policies@2024-05-01' = {
  parent: opImage
  name: 'policy'
  properties: {
    format: 'rawxml'
    value: loadTextContent('../policies/op-image.xml')
  }
  dependsOn: [
    backendMai
    apiPolicy
  ]
}

resource opInfo 'Microsoft.ApiManagement/service/apis/operations@2024-05-01' = {
  parent: api
  name: 'info'
  properties: {
    displayName: 'Live deployments and routing settings'
    method: 'GET'
    urlTemplate: '/info'
  }
}

resource opInfoPolicy 'Microsoft.ApiManagement/service/apis/operations/policies@2024-05-01' = {
  parent: opInfo
  name: 'policy'
  properties: {
    format: 'rawxml'
    value: loadTextContent('../policies/op-info.xml')
  }
  dependsOn: [
    namedValues
    apiPolicy
  ]
}

resource logger 'Microsoft.ApiManagement/service/loggers@2024-05-01' = {
  parent: apim
  name: 'appinsights'
  properties: {
    loggerType: 'applicationInsights'
    description: 'Gateway logs and token metrics'
    resourceId: appInsights.id
    credentials: {
      connectionString: '{{appi-connection}}'
    }
  }
  dependsOn: [
    appInsightsConnection
  ]
}

// Custom metrics must be on for llm-emit-token-metric. Bodies are not logged: logging them would buffer streamed answers.
resource diagnostics 'Microsoft.ApiManagement/service/apis/diagnostics@2024-05-01' = {
  parent: api
  name: 'applicationinsights'
  properties: {
    loggerId: logger.id
    alwaysLog: 'allErrors'
    httpCorrelationProtocol: 'W3C'
    verbosity: 'information'
    logClientIp: false
    metrics: true
    sampling: {
      samplingType: 'fixed'
      percentage: 100
    }
  }
}

output name string = apim.name
output gatewayUrl string = apim.properties.gatewayUrl
output principalId string = apim.identity.principalId
