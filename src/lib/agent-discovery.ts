// Public documentation only: never import credentials or database state here.
export const discovery = {
  name: 'RaidGuild Commerce', version: '0.8.0',
  skillName: 'raidguild-commerce',
  skillDescription: 'Browse RaidGuild products, prepare and submit creator product drafts, and read or prepare authorized commerce bookkeeping through the RaidGuild Commerce API.',
  links: { openapi: '/.well-known/openapi.json', developers: '/developers', llms: '/llms.txt', manifest: '/.well-known/agent.json', skillIndex: '/.well-known/agent-skills/index.json', skill: '/skills/raidguild-commerce/SKILL.md', config: '/api/v1/config', catalog: '/api/v1/catalog/products', me: '/api/v1/me', collectibles: '/collectibles', studio: '/studio', review: '/manage/review', finance: '/finance', portal: 'https://portal.raidguild.org/modules/commerce' },
  scopes: {
    'submissions:write:own': 'Read and edit owned physical creator drafts; writes require fresh Portal member evidence.',
    'submissions:submit': 'Submit an owned revision after human acceptance; also requires submissions:write:own.',
    'finance:read:odyssy': 'Read Odyssy bookkeeping with current owner finance role.',
    'finance:read:guild': 'Read Guild-approved summaries and allocations with current owner finance role.',
    'finance:prepare:odyssy': 'Read Odyssy bookkeeping and prepare draft statements; no approval or money movement.'
  },
  humanOnly: ['agreement acceptance', 'manager review', 'Shopify binding and publication verification', 'finance cost entry and verification', 'reconciliation', 'policy approval', 'settlement approval', 'transfer and creator payment recording'],
} as const;
export const discoveryLinkHeader = `<${discovery.links.openapi}>; rel="service-desc"; type="application/vnd.oai.openapi+json", <${discovery.links.developers}>; rel="service-doc"; type="text/html", <${discovery.links.llms}>; rel="describedby"; type="text/plain"`;
export const agentManifest = { kind: 'raidguild-commerce-agent-directory', schemaVersion: '1', name: discovery.name, version: discovery.version, links: discovery.links, authentication: { type: 'operator-provisioned scoped bearer', introspection: discovery.links.me, scopes: discovery.scopes }, humanOnly: discovery.humanOnly, providers: ['printful','contrado','lulu'], collectibles: {network:'Sepolia',optional:true,ownerApi:'/api/v1/checkouts/{id}/collectible',bearerAccess:false}, notes: ['App-specific directory, not MCP or A2A.', 'Skill index follows draft Agent Skills Discovery v0.2.', 'Read runtime config before acting. Working POC supports end-to-end testing; human consent and supplier holds remain enforced.'] };
export const llmsText = `# RaidGuild Commerce

> Odyssy-operated RaidGuild storefront with public catalog, delegated creator workflows and role-separated bookkeeping. Read runtime capabilities before acting.

${Object.entries(discovery.links).map(([name,url])=>`- [${name}](${url})`).join('\n')}

Private actions require operator-provisioned scoped credentials and current owner permissions. Human acceptance, review, publication verification and financial approvals remain human-only. Physical submissions support Printful, Contrado and Lulu. Digital purchases exist; digital creator submissions are not implemented. The skill index follows a draft discovery proposal; the agent manifest is app-specific, not MCP/A2A.
`;
