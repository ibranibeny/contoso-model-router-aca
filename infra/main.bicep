// Contoso model router lab - everything except the model deployments (scripts/models.sh) and the Azure AI Gateway
// (scripts/aigateway.sh, scenario 2), which use APIs that change by region, subscription and preview status.
//
// Pass 1 (deployApps=false): monitoring, Foundry x2, registry, identity, Container Apps environment, API Management.
// Pass 2 (deployApps=true):  the same, plus the two container apps with the images built by the pipeline.
targetScope = 'resourceGroup'

@description('Region for Foundry (model router, GPT, Grok), API Management and Container Apps.')
param location string = resourceGroup().location

@description('Region for the second Foundry resource that hosts the MAI image models.')
param mediaLocation string = 'eastus'

@description('Suffix that keeps globally unique names unique.')
param suffix string = take(uniqueString(resourceGroup().id), 5)

@description('Publisher e-mail shown in API Management.')
param publisherEmail string

@description('Client ID of the GitHub Actions identity: API Management lets it call the models for smoke tests and evaluations.')
param ciClientId string

@description('false on the first pass (before the images exist), true afterwards.')
param deployApps bool = false

@description('Chat app image, for example crrouterabcde.azurecr.io/chat:<git sha>.')
param chatImage string = ''

@description('Qwen image (Ollama with the model baked in).')
param qwenImage string = ''

@description('Ollama model tag inside the Qwen image.')
param qwenModel string = 'qwen3:4b-instruct-2507-q4_K_M'

@secure()
@description('Shared key between API Management and the Qwen gate container (32+ characters).')
param qwenGateKey string

@description('Scenario 2: AI Gateway base URL with the workspace, for example https://<host>/default. Empty = not set up.')
param aigwBase string = ''

@secure()
@description('Scenario 2: AI Gateway runtime key for the chat app.')
param aigwApiKey string = ''

@description('Scenario 2: AI Gateway aliases the chat app offers.')
param aigwTargets string = 'auto-balanced,auto-quality,auto-cost'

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
  apim: 'apim-router-${suffix}'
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

module apim 'modules/apim.bicep' = {
  name: 'apim'
  params: {
    name: names.apim
    location: location
    tags: tags
    publisherEmail: publisherEmail
    foundryName: foundry.outputs.name
    mediaName: media.outputs.name
    appInsightsName: monitoring.outputs.appInsightsName
    chatClientId: acaEnv.outputs.identityClientId
    ciClientId: ciClientId
    qwenBaseUrl: deployApps ? 'https://ca-qwen.${acaEnv.outputs.defaultDomain}/v1' : ''
    qwenModel: qwenModel
    qwenGateKey: qwenGateKey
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
    qwenGateKey: qwenGateKey
    apimBase: 'https://${names.apim}.azure-api.net/ai'
    aigwBase: aigwBase
    aigwApiKey: aigwApiKey
    aigwTargets: aigwTargets
    appVersion: appVersion
    minReplicasChat: minReplicasChat
  }
  dependsOn: [
    apim
  ]
}

output foundryName string = foundry.outputs.name
output foundryEndpoint string = foundry.outputs.endpoint
output mediaName string = media.outputs.name
output apimName string = apim.outputs.name
output apimGatewayUrl string = apim.outputs.gatewayUrl
output acrName string = acaEnv.outputs.acrName
output acrLoginServer string = acaEnv.outputs.acrLoginServer
output envName string = acaEnv.outputs.envName
output appsIdentityClientId string = acaEnv.outputs.identityClientId
output chatUrl string = deployApps ? 'https://${apps!.outputs.chatFqdn}' : ''
output qwenUrl string = deployApps ? 'https://${apps!.outputs.qwenFqdn}' : ''
output suffix string = suffix
