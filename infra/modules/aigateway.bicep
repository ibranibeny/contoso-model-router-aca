// Azure AI Gateway (Microsoft.ApiManagement/aigateways, generally available) with a system-assigned managed identity.
// Default SKU, public routing, nothing to size. Two role assignments make the whole path keyless:
//   - outbound: the gateway's identity gets Azure AI User (shown as Foundry User in the portal) on the Foundry resource,
//     so it calls the model deployments with its own Microsoft Entra token
//   - inbound:  the chat app's identity gets AI Gateway Models User on the gateway's default workspace, so the app sends
//     a Microsoft Entra token (resource https://ai.gateway.azure.com) instead of a runtime API key
// Learn: azure/ai-gateway/quickstart-create-ai-gateway; AI Gateway docs: security/authenticate-entra
param name string
param location string
param tags object
param foundryName string
@description('Principal (object) ID of the chat app\'s user-assigned identity.')
param appsPrincipalId string

var roles = {
  azureAiUser: '53ca6127-db72-4b80-b1b0-d745d6d5456d'
  aiGatewayModelsUser: 'a6b68e3d-a1f0-4c60-8678-237c050cf4ea'
}

#disable-next-line BCP081
resource gateway 'Microsoft.ApiManagement/aigateways@2026-11-01' = {
  name: name
  location: location
  tags: tags
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    publicNetworkAccess: 'Enabled'
  }
}

#disable-next-line BCP081
resource workspace 'Microsoft.ApiManagement/aigateways/workspaces@2026-11-01' existing = {
  parent: gateway
  name: 'default'
}

resource foundry 'Microsoft.CognitiveServices/accounts@2025-06-01' existing = {
  name: foundryName
}

resource gatewayOnFoundry 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(foundry.id, gateway.id, roles.azureAiUser)
  scope: foundry
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.azureAiUser)
    principalId: gateway.identity.principalId
    principalType: 'ServicePrincipal'
    description: 'Azure AI Gateway calls the model deployments with its own identity (no Foundry keys).'
  }
}

resource appsOnGateway 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(gateway.id, appsPrincipalId, roles.aiGatewayModelsUser)
  scope: workspace
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.aiGatewayModelsUser)
    principalId: appsPrincipalId
    principalType: 'ServicePrincipal'
    description: 'The chat app calls the gateway\'s models with a Microsoft Entra token (no runtime API key).'
  }
}

output name string = gateway.name
output id string = gateway.id
output url string = 'https://${gateway.properties.frontend.defaultHostname}'
output principalId string = gateway.identity.principalId
