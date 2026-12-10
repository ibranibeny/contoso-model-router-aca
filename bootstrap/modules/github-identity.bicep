// The identity GitHub Actions uses, its federated credentials and its role assignments on the resource group.
param location string
param tags object
param identityName string

@description('Federated credentials: [{ name, subject }].')
param subjects array

var roles = {
  contributor: 'b24988ac-6180-42a0-ab88-20f7382dd24c'
  rbacAdministrator: 'f58310d9-a9f6-439a-9e8d-f62e7b41a168'
  acrPull: '7f951dda-4ed3-4680-a7ca-43fe172d538d'
  openAiUser: '5e0bd9bd-7b93-4f28-af87-19fc36ad61bd'
  cognitiveServicesUser: 'a97b65f3-24c7-4388-baec-2e87135dc908'
  azureAiUser: '53ca6127-db72-4b80-b1b0-d745d6d5456d'
  aiGatewayModelsUser: 'a6b68e3d-a1f0-4c60-8678-237c050cf4ea'
  reader: 'acdd72a7-3385-48ef-bd42-f606fba81ae7'
}

// The pipeline may only create or delete assignments of these roles, and only for service principals (managed identities).
var delegated = join([
  roles.acrPull
  roles.openAiUser
  roles.cognitiveServicesUser
  roles.azureAiUser
  roles.aiGatewayModelsUser
  roles.reader
], ', ')
var condition = '((!(ActionMatches{\'Microsoft.Authorization/roleAssignments/write\'})) OR (@Request[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {${delegated}} AND @Request[Microsoft.Authorization/roleAssignments:PrincipalType] ForAnyOfAnyValues:StringEqualsIgnoreCase {\'ServicePrincipal\'})) AND ((!(ActionMatches{\'Microsoft.Authorization/roleAssignments/delete\'})) OR (@Resource[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {${delegated}} AND @Resource[Microsoft.Authorization/roleAssignments:PrincipalType] ForAnyOfAnyValues:StringEqualsIgnoreCase {\'ServicePrincipal\'}))'

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2023-01-31' = {
  name: identityName
  location: location
  tags: tags
}

@batchSize(1)
resource credentials 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2023-01-31' = [for s in subjects: {
  parent: identity
  name: s.name
  properties: {
    issuer: 'https://token.actions.githubusercontent.com'
    subject: s.subject
    audiences: [
      'api://AzureADTokenExchange'
    ]
  }
}]

resource contributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, identity.id, roles.contributor)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.contributor)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    description: 'GitHub Actions: deploy the lab templates, push images, deploy models.'
  }
}

resource rbacAdmin 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, identity.id, roles.rbacAdministrator)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.rbacAdministrator)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    description: 'GitHub Actions: assign only AcrPull, Cognitive Services OpenAI User, Cognitive Services User, Azure AI User, AI Gateway Models User and Reader, only to managed identities.'
    condition: condition
    conditionVersion: '2.0'
  }
}

// Smoke tests and evaluations call the AI Gateway as this identity, with a Microsoft Entra token (no runtime API key).
resource gatewayModelsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, identity.id, roles.aiGatewayModelsUser)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.aiGatewayModelsUser)
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    description: 'GitHub Actions: call the AI Gateway aliases for smoke tests and evaluations.'
  }
}

output clientId string = identity.properties.clientId
output principalId string = identity.properties.principalId
output subjects array = [for s in subjects: s.subject]
