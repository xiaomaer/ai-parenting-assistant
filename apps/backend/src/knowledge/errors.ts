export class KnowledgeError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly fields: string[] = [],
  ) {
    super(message);
  }
}
