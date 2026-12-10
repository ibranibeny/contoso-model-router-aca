// The two container apps.
//   ca-chat  chat front end + backend for frontend. Calls Azure AI Gateway with its managed identity (Microsoft Entra
//            token, AI Gateway Models User role) for every chat model, and the MAI image API directly (keyless).
//   ca-qwen  Qwen on Ollama (CPU, scale to zero) plus a small gate container. Only the AI Gateway holds the gate key.
param location string
param tags object
param envId string
param identityId string
param identityClientId string
param acrLoginServer string
param chatImage string
param qwenImage string
param qwenModel string
@secure()
param qwenGateKey string
@description('AI Gateway runtime URL with the workspace, for example https://<host>/default.')
param aigwBase string
param aigwId string
@description('Comma-separated aliases the chat app offers.')
param aigwTargets string
param foundryId string
param mediaId string
param mediaEndpoint string
param appVersion string = 'dev'
param minReplicasChat int = 0
param maxReplicasQwen int = 1

var chatEnv = [
  {
    name: 'PORT'
    value: '8080'
  }
  {
    name: 'APP_VERSION'
    value: appVersion
  }
  {
    name: 'AZURE_CLIENT_ID'
    value: identityClientId
  }
  {
    name: 'AIGW_BASE'
    value: aigwBase
  }
  {
    name: 'AIGW_TOKEN_RESOURCE'
    value: 'https://ai.gateway.azure.com'
  }
  {
    name: 'AIGW_TARGETS'
    value: aigwTargets
  }
  {
    name: 'AIGW_ID'
    value: aigwId
  }
  {
    name: 'FOUNDRY_ID'
    value: foundryId
  }
  {
    name: 'MEDIA_ID'
    value: mediaId
  }
  {
    name: 'MEDIA_ENDPOINT'
    value: mediaEndpoint
  }
  {
    name: 'JUDGE_TARGET'
    value: 'gpt-sol'
  }
]

resource chat 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-chat'
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityId}': {}
    }
  }
  properties: {
    managedEnvironmentId: envId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
      }
      registries: [
        {
          server: acrLoginServer
          identity: identityId
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'chat'
          image: chatImage
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: chatEnv
          probes: [
            {
              type: 'Liveness'
              httpGet: {
                path: '/healthz'
                port: 8080
              }
              initialDelaySeconds: 5
              periodSeconds: 30
            }
            {
              type: 'Readiness'
              httpGet: {
                path: '/healthz'
                port: 8080
              }
              initialDelaySeconds: 2
              periodSeconds: 10
            }
          ]
        }
      ]
      scale: {
        minReplicas: minReplicasChat
        maxReplicas: 3
        rules: [
          {
            name: 'http'
            http: {
              metadata: {
                concurrentRequests: '30'
              }
            }
          }
        ]
      }
    }
  }
}

resource qwen 'Microsoft.App/containerApps@2024-03-01' = {
  name: 'ca-qwen'
  location: location
  tags: tags
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: {
      '${identityId}': {}
    }
  }
  properties: {
    managedEnvironmentId: envId
    workloadProfileName: 'Consumption'
    configuration: {
      activeRevisionsMode: 'Single'
      ingress: {
        external: true
        targetPort: 8080
        transport: 'auto'
        allowInsecure: false
      }
      registries: [
        {
          server: acrLoginServer
          identity: identityId
        }
      ]
      secrets: [
        {
          name: 'gate-key'
          value: qwenGateKey
        }
      ]
    }
    template: {
      containers: [
        {
          name: 'gate'
          image: chatImage
          command: [
            'node'
            'gate.mjs'
          ]
          resources: {
            cpu: json('0.5')
            memory: '1Gi'
          }
          env: [
            {
              name: 'PORT'
              value: '8080'
            }
            {
              name: 'GATE_KEY'
              secretRef: 'gate-key'
            }
            {
              name: 'OLLAMA_URL'
              value: 'http://127.0.0.1:11434'
            }
            {
              name: 'QWEN_MODEL'
              value: qwenModel
            }
          ]
          probes: [
            {
              type: 'Readiness'
              httpGet: {
                path: '/healthz'
                port: 8080
              }
              initialDelaySeconds: 5
              periodSeconds: 5
              failureThreshold: 10
            }
          ]
        }
        {
          name: 'ollama'
          image: qwenImage
          resources: {
            cpu: json('3.5')
            memory: '7Gi'
          }
          env: [
            {
              name: 'OLLAMA_HOST'
              value: '127.0.0.1:11434'
            }
            {
              name: 'OLLAMA_KEEP_ALIVE'
              value: '24h'
            }
          ]
        }
      ]
      scale: {
        minReplicas: 0
        maxReplicas: maxReplicasQwen
        rules: [
          {
            name: 'http'
            http: {
              metadata: {
                concurrentRequests: '4'
              }
            }
          }
        ]
      }
    }
  }
}

output chatFqdn string = chat.properties.configuration.ingress.fqdn
output qwenFqdn string = qwen.properties.configuration.ingress.fqdn
output chatLatestRevision string = chat.properties.latestRevisionName
