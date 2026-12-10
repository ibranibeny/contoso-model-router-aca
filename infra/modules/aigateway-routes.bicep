// What the chat app calls on Azure AI Gateway. Everything is a child of the gateway's default workspace (API 2026-11-01).
//
//   Model provider foundry-router (type Foundry, managed identity)
//     one backend model per deployment: router-balanced, router-quality, router-cost (model router, one routing mode
//     each), gpt-sol, gpt-luna, grok-fast
//   Model provider qwen-aca (type Custom): the Qwen app on Container Apps; the gateway alone holds its gate key
//   Aliases (the "model" value apps send), each with a token limit per caller identity:
//     scenario 1  router-balanced | router-quality | router-cost -> one model router deployment each.
//                 The routing mode is a setting of the Foundry deployment.
//     scenario 2  auto-balanced | auto-quality | auto-cost -> gpt-luna, gpt-sol, grok-fast with automatic model
//                 selection (preview): model router ranks the alias's models for each prompt, the gateway calls the
//                 chosen deployment. The objective is a setting of the alias.
//     direct      gpt-sol, gpt-luna, grok-fast, qwen
// Learn: azure/foundry/openai/how-to/model-router-ai-gateway; AI Gateway labs 03 (custom providers), 06 (token limits)
// and 28 (automatic model selection).
param gatewayName string
param foundryId string
param foundryEndpoint string

@description('[{ name, model, version }] - the Foundry deployments to publish.')
param foundryDeployments array

param qwenBaseUrl string
param qwenModel string

@secure()
param qwenGateKey string

param tokensPerMinute int

@description('Model router names that automatic model selection may choose among (they must be in the model router pool).')
param autoSelectorModels array = [
  'gpt-5.6-luna'
  'gpt-5.6-sol'
  'grok-4-1-fast-reasoning'
  'gpt-5.4-mini'
]

var objectives = [
  'Balanced'
  'Quality'
  'Cost'
]
var autoBackends = filter(foundryDeployments, d => contains(autoSelectorModels, d.model))
var withAuto = length(autoBackends) >= 2
var withQwen = !empty(qwenGateKey)
var tokenLimit = [
  {
    type: 'tokenLimit'
    count: tokensPerMinute
    period: 'minute'
    counterKey: [
      'identity'
    ]
  }
]

#disable-next-line BCP081
resource gateway 'Microsoft.ApiManagement/aigateways@2026-11-01' existing = {
  name: gatewayName
}

#disable-next-line BCP081
resource workspace 'Microsoft.ApiManagement/aigateways/workspaces@2026-11-01' existing = {
  parent: gateway
  name: 'default'
}

#disable-next-line BCP081
resource foundryProvider 'Microsoft.ApiManagement/aigateways/workspaces/modelProviders@2026-11-01' = {
  parent: workspace
  name: 'foundry-router'
  properties: {
    modelProviderType: 'Foundry'
    displayName: 'Microsoft Foundry ${last(split(foundryId, '/'))}'
    description: 'Model router, GPT and Grok deployments. The gateway signs in with its managed identity.'
    foundry: {
      endpoint: {
        url: foundryEndpoint
      }
      resourceIds: [
        foundryId
      ]
    }
    authentication: {
      managedIdentity: {
        resource: 'https://cognitiveservices.azure.com/'
      }
    }
  }
}

@batchSize(1)
#disable-next-line BCP081
resource models 'Microsoft.ApiManagement/aigateways/workspaces/modelProviders/models@2026-11-01' = [for d in foundryDeployments: {
  parent: foundryProvider
  name: d.name
  properties: {
    displayName: d.model == 'model-router' ? 'model-router (${d.name})' : d.model
    description: d.model == 'model-router' ? 'Model router deployment; its routing mode is set on the Foundry deployment.' : 'Direct deployment of ${d.model}.'
    supportedEndpoints: d.model == 'model-router' || startsWith(d.model, 'gpt-') ? [
      '/openai/v1/chat/completions'
      '/openai/v1/responses'
    ] : [
      '/openai/v1/chat/completions'
    ]
    // modelName is the value the gateway sends in the request's "model" field. Foundry's v1 API expects the
    // deployment name there, so it is the deployment name (gpt-sol), not the model name (gpt-5.6-sol): with the model
    // name, Foundry answers 404 DeploymentNotFound (seen in this lab's first smoke test). The model name stays in
    // displayName and, for automatic model selection, in the alias's selectorModelName.
    deployment: {
      resourceId: '${foundryId}/deployments/${d.name}'
      modelName: d.name
      modelVersion: d.version
    }
  }
}]

@batchSize(1)
#disable-next-line BCP081
resource directAliases 'Microsoft.ApiManagement/aigateways/workspaces/aliases@2026-11-01' = [for (d, i) in foundryDeployments: {
  parent: workspace
  name: d.name
  properties: {
    aliasName: d.name
    description: d.model == 'model-router' ? 'Scenario 1: Foundry model router deployment ${d.name}.' : 'Direct model ${d.model}.'
    backendModels: [
      {
        resourceId: models[i].id
      }
    ]
    policies: tokenLimit
  }
}]

var autoBackendModels = [for b in autoBackends: {
  resourceId: '${foundryProvider.id}/models/${b.name}'
  selectorModelName: b.model
  priority: 0
  weight: 1
}]

@batchSize(1)
#disable-next-line BCP081
resource autoAliases 'Microsoft.ApiManagement/aigateways/workspaces/aliases@2026-11-01' = [for o in objectives: if (withAuto) {
  parent: workspace
  name: 'auto-${toLower(o)}'
  properties: {
    aliasName: 'auto-${toLower(o)}'
    description: 'Scenario 2: automatic model selection (preview), objective ${o}, model first.'
    backendModels: autoBackendModels
    selectionOrder: [
      'autoModelSelection'
      'priority'
    ]
    autoModelSelection: {
      objective: o
      allowedRequestOverrides: [
        'objective'
      ]
    }
    policies: tokenLimit
  }
  dependsOn: [
    models
    directAliases
  ]
}]

// Leave /v1 off the base URL: the model's supportedEndpoints holds the provider path. A custom provider takes exactly
// one secret header, which reads never return, so every deployment sends the gate key again.
#disable-next-line BCP081
resource qwenProvider 'Microsoft.ApiManagement/aigateways/workspaces/modelProviders@2026-11-01' = if (withQwen) {
  parent: workspace
  name: 'qwen-aca'
  properties: {
    modelProviderType: 'Custom'
    displayName: 'Qwen on Azure Container Apps'
    description: 'Self-hosted Qwen (Ollama, OpenAI-compatible). Qwen is not in the model router pool.'
    custom: {
      endpoint: {
        url: qwenBaseUrl
      }
    }
    authentication: {
      headers: [
        {
          name: 'x-gate-key'
          value: qwenGateKey
        }
      ]
    }
  }
  dependsOn: [
    autoAliases
  ]
}

#disable-next-line BCP081
resource qwenBackend 'Microsoft.ApiManagement/aigateways/workspaces/modelProviders/models@2026-11-01' = if (withQwen) {
  parent: qwenProvider
  name: 'qwen3-4b'
  properties: {
    displayName: 'Qwen3 4B Instruct (CPU)'
    description: 'Ollama model ${qwenModel} on Container Apps, scales to zero.'
    supportedEndpoints: [
      '/v1/chat/completions'
    ]
    deployment: {
      modelName: qwenModel
    }
  }
}

#disable-next-line BCP081
resource qwenAlias 'Microsoft.ApiManagement/aigateways/workspaces/aliases@2026-11-01' = if (withQwen) {
  parent: workspace
  name: 'qwen'
  properties: {
    aliasName: 'qwen'
    description: 'Self-hosted Qwen on Container Apps (not in the model router pool, so it is routed directly).'
    backendModels: [
      {
        resourceId: qwenBackend.id
      }
    ]
    policies: [
      {
        type: 'tokenLimit'
        count: 20000
        period: 'minute'
        counterKey: [
          'identity'
        ]
      }
    ]
  }
}

var directNames = [for d in foundryDeployments: d.name]
var autoNames = [for o in objectives: 'auto-${toLower(o)}']

output aliasNames array = concat(directNames, withAuto ? autoNames : [], withQwen ? [ 'qwen' ] : [])
output chatCompletionsUrl string = 'https://${gateway.properties.frontend.defaultHostname}/default/models/openai/v1/chat/completions'
