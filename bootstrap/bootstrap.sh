#!/usr/bin/env bash
# One-time bootstrap for the Contoso model router lab. Run it in Azure Cloud Shell (Bash) as a subscription Owner:
#
#   git clone https://github.com/ibranibeny/contoso-model-router-aca.git && cd contoso-model-router-aca
#   bash bootstrap/bootstrap.sh
#
# It registers the resource providers, deploys bootstrap/main.bicep (resource group + GitHub identity + roles), makes sure
# the Azure AI Gateway data plane is known to the tenant, and gives you (the signed-in user) data-plane roles on the
# resource group so the Foundry and AI Gateway playgrounds work with your own Entra ID.
# At the end it prints the three values to store as GitHub repository secrets.
set -euo pipefail
: "${GITHUB_REPOSITORY:=ibranibeny/contoso-model-router-aca}"
: "${LOCATION:=eastus2}"
: "${RG:=rg-contoso-router-aca}"
: "${SUBJECT_FORMAT:=immutable}"

echo "==> Subscription"
az account show --query "{name:name, id:id, tenant:tenantId, user:user.name}" -o table

echo "==> GitHub IDs for $GITHUB_REPOSITORY"
read -r OWNER_ID REPO_ID < <(curl -fsS "https://api.github.com/repos/$GITHUB_REPOSITORY" | jq -r '"\(.owner.id) \(.id)"')
echo "    owner id $OWNER_ID, repository id $REPO_ID"

echo "==> Resource providers"
for p in Microsoft.App Microsoft.ApiManagement Microsoft.CognitiveServices Microsoft.ContainerRegistry \
         Microsoft.OperationalInsights Microsoft.Insights Microsoft.ManagedIdentity; do
  az provider register --namespace "$p" -o none
  echo "    $p"
done

echo "==> Bootstrap deployment (resource group, identity, federated credentials, roles)"
OUT=$(az deployment sub create --name "bootstrap-router-aca" --location "$LOCATION" \
  --template-file bootstrap/main.bicep \
  --parameters location="$LOCATION" resourceGroupName="$RG" \
               githubOwner="${GITHUB_REPOSITORY%/*}" githubOwnerId="$OWNER_ID" \
               githubRepo="${GITHUB_REPOSITORY#*/}" githubRepoId="$REPO_ID" subjectFormat="$SUBJECT_FORMAT" \
  --query properties.outputs -o json)
echo "$OUT" | jq -r '.federatedSubjects.value[] | "    trusts \(.)"'

echo "==> Azure AI Gateway data plane in this tenant (managed identities get tokens for https://ai.gateway.azure.com)"
AIGW_APP=18550318-e177-4205-a743-6816d6fcdc3f
if az ad sp show --id "$AIGW_APP" -o none 2>/dev/null; then
  echo "    service principal of Azure AI Gateway Dataplane is present"
elif az ad sp create --id "$AIGW_APP" -o none 2>/dev/null; then
  echo "    service principal of Azure AI Gateway Dataplane created"
else
  echo "    !! could not create it: ask an Entra administrator to run  az ad sp create --id $AIGW_APP"
fi

echo "==> Data-plane roles for you on $RG (Foundry playgrounds, AI Gateway catalog playground with Entra ID, evaluations)"
ME=$(az ad signed-in-user show --query id -o tsv)
SCOPE="/subscriptions/$(az account show --query id -o tsv)/resourceGroups/$RG"
for role in 53ca6127-db72-4b80-b1b0-d745d6d5456d a97b65f3-24c7-4388-baec-2e87135dc908 a6b68e3d-a1f0-4c60-8678-237c050cf4ea; do
  az role assignment create --assignee-object-id "$ME" --assignee-principal-type User --role "$role" --scope "$SCOPE" -o none 2>/dev/null \
    && echo "    $(az role definition list --name "$role" --query '[0].roleName' -o tsv)" || echo "    $role (already assigned)"
done

cat <<MSG

Done. Add these repository secrets (GitHub > Settings > Secrets and variables > Actions > New repository secret):
  AZURE_CLIENT_ID        $(echo "$OUT" | jq -r .clientId.value)
  AZURE_TENANT_ID        $(echo "$OUT" | jq -r .tenantId.value)
  AZURE_SUBSCRIPTION_ID  $(echo "$OUT" | jq -r .subscriptionId.value)
Then run the "Deploy to Azure" workflow (Actions > Deploy to Azure > Run workflow).
MSG
