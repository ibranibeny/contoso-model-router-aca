// Log Analytics (Container Apps logs) and workspace-based Application Insights (chat app telemetry; connect it to the
// Azure AI Gateway in its portal under Monitoring to see routing traces).
param lawName string
param appInsightsName string
param location string
param tags object

resource law 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: lawName
  location: location
  tags: tags
  properties: {
    sku: {
      name: 'PerGB2018'
    }
    retentionInDays: 30
  }
}

resource appInsights 'Microsoft.Insights/components@2020-02-02' = {
  name: appInsightsName
  location: location
  tags: tags
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: law.id
  }
}

output lawName string = law.name
output appInsightsName string = appInsights.name
