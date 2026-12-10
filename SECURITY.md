# Security

This is a public demo repository with fictitious names (Contoso). Please don't open public issues for security problems.
Report them privately with **Security > Report a vulnerability** (GitHub private vulnerability reporting).

What the lab does to stay safe:

- No keys to Microsoft Foundry: local authentication is disabled and every caller uses Microsoft Entra ID.
- No gateway keys either: the chat app and the pipeline call Azure AI Gateway with Microsoft Entra tokens (role AI
  Gateway Models User), and the gateway calls Foundry with its own managed identity. The only shared secret is the Qwen
  gate key, held by the gateway's custom model provider and the Qwen container app.
- GitHub Actions reaches Azure with OpenID Connect and a user-assigned managed identity limited to one resource group.
  Its role-assignment rights are restricted by an ABAC condition to six roles and to managed identities.
- GitHub Advanced Security: CodeQL code scanning (JavaScript and workflows), secret scanning with push protection,
  Dependabot alerts, security updates and version updates, dependency review on pull requests, and automatic Copilot
  code review through the main branch ruleset.
- The chat app is a demo. Before you expose it to real users, add Container Apps authentication (Microsoft Entra ID)
  and lower the token limits on the AI Gateway aliases.
