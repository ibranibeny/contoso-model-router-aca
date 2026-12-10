// Contoso model router lab - Azure AI Gateway only (no API Management).
// Everything except the model deployments, which scripts/models.sh makes because the model router pool and model access
// differ by region and subscription.
//
// Pass 1 (deployApps=false): monitoring, Foundry x2, registry, identity, Container Apps environment, and the Azure AI
//                            Gateway with its roles (the gateway takes a few minutes to activate, so it starts early).
// Pass 2 (deployApps=true):  the same, plus the gateway's model providers, models and aliases (they need the model
//                            deployments and the Qwen app's address) and the two container apps.
targetScope = 'resourceGroup'

@description('Region for Foundry (model router, GPT, Grok), Azure AI Gateway and Container Apps.')
param location string = resourceGroup().location

@description('Region for the second Foundry resource that hosts the MAI image models.')
param mediaLocation string = 'eastus'

@description('Suffix that keeps globally unique names unique.')
param suffix string = take(uniqueString(resourceGroup().id), 5)

@description('false on the first pass (before the model deployments and images exist), true afterwards.')
param deployApps bool = false

@description('Chat app image, for example crrouterabcde.azurecr.io/chat:<git sha>.')
param chatImage string = ''

@description('Qwen image (Ollama with the model baked in).')
param qwenImage string = ''

@description('Ollama model tag inside the Qwen image.')
param qwenModel string = 'qwen3:4b-instruct-2507-q4_K_M'

@secure()
@description('Key that only the AI Gateway sends to the Qwen gate container (32+ characters).')
param qwenGateKey string = ''

@description('Deployments of the main Foundry resource, read by scripts/deploy-infra.sh before pass 2: [{ name, model, version }].')
param foundryDeployments array = []

@description('Tokens per minute for each caller identity, on every alias.')
param tokensPerMinute int = 60000

@description('Shown in the chat app footer.')
param appVersion string = 'dev'

@description('Minimum chat replicas (0 = scale to zero when idle).')
param minReplicasChat int = 0

param tags object = {
  workload: 'contoso-model-router-lab'
  environment: 'lab'
  'cost-center': 'demo'
}

var names = {
  law: 'log-router-${suffix}'
  appInsights: 'appi-router-${suffix}'
  foundry: 'fdy-router-${suffix}'
  media: 'fdy-media-${suffix}'
  project: 'proj-router-lab'
  aigw: 'aigw-router-${suffix}'
  acr: 'crrouter${suffix}'
  env: 'cae-router-${suffix}'
  identity: 'id-aca-${suffix}'
}

module monitoring 'modules/monitoring.bicep' = {
  name: 'monitoring'
  params: {
    lawName: names.law
    appInsightsName: names.appInsights
    location: location
    tags: tags
  }
}

module foundry 'modules/foundry.bicep' = {
  name: 'foundry'
  params: {
    name: names.foundry
    location: location
    projectName: names.project
    tags: tags
  }
}

module media 'modules/foundry.bicep' = {
  name: 'foundry-media'
  params: {
    name: names.media
    location: mediaLocation
    tags: tags
  }
}

module acaEnv 'modules/aca-env.bicep' = {
  name: 'aca-env'
  params: {
    envName: names.env
    acrName: names.acr
    identityName: names.identity
    lawName: monitoring.outputs.lawName
    location: location
    tags: tags
  }
}

module aigw 'modules/aigateway.bicep' = {
  name: 'aigateway'
  params: {
    name: names.aigw
    location: location
    tags: tags
    foundryName: foundry.outputs.name
    appsPrincipalId: acaEnv.outputs.identityPrincipalId
  }
}

module appRoles 'modules/app-roles.bicep' = {
  name: 'app-roles'
  params: {
    mediaName: media.outputs.name
    appsPrincipalId: acaEnv.outputs.identityPrincipalId
  }
}

module routes 'modules/aigateway-routes.bicep' = if (deployApps) {
  name: 'aigateway-routes'
  params: {
    gatewayName: aigw.outputs.name
    foundryId: foundry.outputs.id
    foundryEndpoint: foundry.outputs.endpoint
    foundryDeployments: foundryDeployments
    qwenBaseUrl: 'https://ca-qwen.${acaEnv.outputs.defaultDomain}'
    qwenModel: qwenModel
    qwenGateKey: qwenGateKey
    tokensPerMinute: tokensPerMinute
  }
}

module apps 'modules/apps.bicep' = if (deployApps) {
  name: 'apps'
  params: {
    location: location
    tags: tags
    envId: acaEnv.outputs.envId
    identityId: acaEnv.outputs.identityId
    identityClientId: acaEnv.outputs.identityClientId
    acrLoginServer: acaEnv.outputs.acrLoginServer
    chatImage: chatImage
    qwenImage: qwenImage
    qwenModel: qwenModel
    qwenGateKey: qwenGateKey
    aigwBase: '${aigw.outputs.url}/default'
    aigwId: aigw.outputs.id
    aigwTargets: join(routes!.outputs.aliasNames, ',')
    foundryId: foundry.outputs.id
    mediaId: media.outputs.id
    mediaEndpoint: 'https://${media.outputs.name}.services.ai.azure.com'
    appVersion: appVersion
    minReplicasChat: minReplicasChat
  }
}

output foundryName string = foundry.outputs.name
output foundryEndpoint string = foundry.outputs.endpoint
output mediaName string = media.outputs.name
output aigwName string = aigw.outputs.name
output aigwUrl string = aigw.outputs.url
output acrName string = acaEnv.outputs.acrName
output acrLoginServer string = acaEnv.outputs.acrLoginServer
output envName string = acaEnv.outputs.envName
output appsIdentityClientId string = acaEnv.outputs.identityClientId
output aliases array = deployApps ? routes!.outputs.aliasNames : []
output chatUrl string = deployApps ? 'https://${apps!.outputs.chatFqdn}' : ''
output qwenUrl string = deployApps ? 'https://${apps!.outputs.qwenFqdn}' : ''
output suffix string = suffix
