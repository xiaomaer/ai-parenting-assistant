export const accountUserSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'name', 'email'],
  properties: {
    id: { type: 'string' },
    name: { type: 'string' },
    email: { type: 'string' },
  },
} as const;

export type AccountUser = { id: string; name: string; email: string };
export type AuthConfigResponse = { allowRegistration: boolean };

export const authConfigResponseSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['allowRegistration'],
  properties: { allowRegistration: { type: 'boolean' } },
} as const;

export const profileInputSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['displayName'],
  properties: {
    displayName: {
      type: 'string',
      minLength: 1,
      maxLength: 80,
      pattern: '\\S',
    },
  },
} as const;

export const profileSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['id', 'displayName', 'createdAt'],
  properties: {
    id: { type: 'string' },
    displayName: { type: 'string' },
    createdAt: { type: 'string' },
  },
} as const;

export type ProfileInput = { displayName: string };
export type Profile = { id: string; displayName: string; createdAt: string };
