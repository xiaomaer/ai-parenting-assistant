export class ActionError extends Error {
  constructor(
    public statusCode: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export const actionConflict = (
  message = '行动或来源已变化，请重新加载后确认',
) => new ActionError(409, 'CONFLICT', message);

export const actionNotFound = () =>
  new ActionError(404, 'NOT_FOUND', '接口不存在');
