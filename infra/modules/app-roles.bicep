// Roles of the chat app's managed identity outside the gateway:
//   - Cognitive Services User on the media Foundry resource: the app calls the MAI image API itself, because image
//     generation isn't one of the model APIs that Azure AI Gateway serves (chat completions, responses, messages,
//     embeddings) and model router doesn't rank image requests
//   - Reader on the resource group: the Routing setup tab reads the deployments' routing modes and the gateway aliases'
//     objectives from Azure Resource Manager
param mediaName string
@description('Principal (object) ID of the chat app\'s user-assigned identity.')
param appsPrincipalId string

var roles = {
  cognitiveServicesUser: 'a97b65f3-24c7-4388-baec-2e87135dc908'
  reader: 'acdd72a7-3385-48ef-bd42-f606fba81ae7'
}

resource media 'Microsoft.CognitiveServices/accounts@2025-06-01' existing = {
  name: mediaName
}

resource mediaUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(media.id, appsPrincipalId, roles.cognitiveServicesUser)
  scope: media
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.cognitiveServicesUser)
    principalId: appsPrincipalId
    principalType: 'ServicePrincipal'
    description: 'The chat app calls the MAI image deployments with Microsoft Entra ID (no keys).'
  }
}

resource reader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, appsPrincipalId, roles.reader)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.reader)
    principalId: appsPrincipalId
    principalType: 'ServicePrincipal'
    description: 'The chat app shows the live routing settings (deployments and gateway aliases), read-only.'
  }
}
