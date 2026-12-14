<sso>
Sign in directly with your Cloudron account to open ALOHA Studio, connect your preferred AI CLI or API key (or import an encrypted AI Profile), and launch your first ALOHA site.
</sso>
<nosso>
ALOHA Studio has local authentication enabled because Cloudron SSO was disabled during installation. Configure `ALOHA_DEV_AUTH` or reinstall with Cloudron SSO enabled for team login.
</nosso>

### Dual-Origin Setup

- **ALOHA Studio (Primary Domain, Port 3000):** Protected control plane for building, restoring versions, inspecting tables/users/mail, and managing AI credentials.
- **Live ALOHA App (`LIVE_DOMAIN`, Port 3001):** Isolated origin serving your live site and visitors with zero access to Studio OIDC cookies or secrets.

### Email & Internal AI Endpoints

- Outgoing (`sendmail`) and incoming (`recvmail` -> `/_hooks/mail`) email work automatically once configured in Cloudron's app Email settings.
- To connect a local Cloudron Ollama or LiteLLM instance, add its internal hostname under **Share & AI -> Allowed Internal Hosts** (or set `ALOHA_ALLOWED_INTERNAL_HOSTS` in Cloudron `env`).
