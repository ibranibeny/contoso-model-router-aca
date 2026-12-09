using './main.bicep'

// The pipeline passes ciClientId, deployApps, the images, the gate key and the AI Gateway settings on the command line.
param mediaLocation = readEnvironmentVariable('MEDIA_LOCATION', 'eastus')
param publisherEmail = readEnvironmentVariable('PUBLISHER_EMAIL', 'platform@contoso.com')
param ciClientId = readEnvironmentVariable('CI_CLIENT_ID', '')
param qwenGateKey = readEnvironmentVariable('QWEN_GATE_KEY', '')
param aigwApiKey = readEnvironmentVariable('AIGW_API_KEY', '')
