export function knowledgeAdminAccounts(env: NodeJS.ProcessEnv = process.env) {
  return new Set(
    (env.KNOWLEDGE_ADMIN_ACCOUNT_IDS ?? '')
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean),
  );
}
