// One-time bootstrap, run by a subscription Owner (bootstrap/bootstrap.sh does it in Azure Cloud Shell):
//   - the resource group for the lab
//   - the user-assigned managed identity that GitHub Actions signs in as (OpenID Connect, no secrets)
//   - federated credentials for the "production" environment and the main branch of this repository only
//   - Contributor on the resource group, plus Role Based Access Control Administrator limited by an ABAC condition to
//     the roles the templates assign (AcrPull, Cognitive Services OpenAI User, Cognitive Services User, Azure AI User,
//     AI Gateway Models User, Reader) and to service principals (managed identities) only
//   - AI Gateway Models User on the resource group, so smoke tests and evaluations can call the gateway keylessly
targetScope = 'subscription'

param location string = 'eastus2'
param resourceGroupName string = 'rg-contoso-router-aca'
param identityName string = 'id-github-router-aca'

@description('GitHub account or organization that owns the repository.')
param githubOwner string

@description('Numeric ID of the owner (GitHub API: repos/OWNER/REPO -> owner.id).')
param githubOwnerId string

param githubRepo string = 'contoso-model-router-aca'

@description('Numeric ID of the repository (GitHub API: repos/OWNER/REPO -> id).')
param githubRepoId string

@description('immutable (repositories created after 15 July 2026: repo:OWNER@OWNER_ID/REPO@REPO_ID:...) or classic (repo:OWNER/REPO:...).')
@allowed([
  'immutable'
  'classic'
])
param subjectFormat string = 'immutable'

param environmentName string = 'production'
param mainBranch string = 'main'

param tags object = {
  workload: 'contoso-model-router-lab'
  environment: 'lab'
  'cost-center': 'demo'
}

var subjectPrefix = subjectFormat == 'classic' ? 'repo:${githubOwner}/${githubRepo}' : 'repo:${githubOwner}@${githubOwnerId}/${githubRepo}@${githubRepoId}'

resource rg 'Microsoft.Resources/resourceGroups@2024-03-01' = {
  name: resourceGroupName
  location: location
  tags: tags
}

module identity 'modules/github-identity.bicep' = {
  name: 'github-identity'
  scope: rg
  params: {
    location: location
    tags: tags
    identityName: identityName
    subjects: [
      {
        name: 'github-environment-${environmentName}'
        subject: '${subjectPrefix}:environment:${environmentName}'
      }
      {
        name: 'github-branch-${mainBranch}'
        subject: '${subjectPrefix}:ref:refs/heads/${mainBranch}'
      }
    ]
  }
}

output resourceGroupName string = rg.name
output clientId string = identity.outputs.clientId
output principalId string = identity.outputs.principalId
output tenantId string = tenant().tenantId
output subscriptionId string = subscription().subscriptionId
output federatedSubjects array = identity.outputs.subjects
