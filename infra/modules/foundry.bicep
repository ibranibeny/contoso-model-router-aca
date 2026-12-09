// Microsoft Foundry resource (kind AIServices). Keys are disabled: every caller uses Microsoft Entra ID.
// The custom subdomain is required for Entra ID calls. Model deployments are made by scripts/models.sh,
// because the model router pool and model access differ by region and subscription.
param name string
param location string
param tags object
@description('Foundry project to create on this resource; empty = none.')
param projectName string = ''

resource account 'Microsoft.CognitiveServices/accounts@2025-06-01' = {
  name: name
  location: location
  tags: tags
  kind: 'AIServices'
  sku: {
    name: 'S0'
  }
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    customSubDomainName: name
    allowProjectManagement: true
    publicNetworkAccess: 'Enabled'
    disableLocalAuth: true
  }
}

resource project 'Microsoft.CognitiveServices/accounts/projects@2025-06-01' = if (!empty(projectName)) {
  parent: account
  name: empty(projectName) ? 'none' : projectName
  location: location
  tags: tags
  identity: {
    type: 'SystemAssigned'
  }
  properties: {
    displayName: 'Model router lab'
    description: 'Contoso model router lab: router deployments, GPT and Grok baselines, evaluations'
  }
}

output name string = account.name
output id string = account.id
output endpoint string = account.properties.endpoint
