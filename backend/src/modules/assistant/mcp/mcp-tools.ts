import type { AiSchema } from '../client/ai-provider.port';

/**
 * The tools the MCP server opens (HC-75, ADR-0010 point 6): exactly the booking chat tools, nothing more.
 * Only `create_booking_draft` prepares something, and it writes nothing (the booking is made by the customer in the
 * app). `handoff_to_staff` and any future tool stay closed until they are added here on purpose.
 */
export const MCP_TOOL_NAMES = [
  'search_services',
  'get_service_options',
  'get_quote',
  'get_my_addresses',
  'get_availability',
  'create_booking_draft',
  'get_my_bookings',
] as const;

/** JSON Schema of a tool input as MCP clients read it */
export interface McpInputSchema {
  type: string;
  description?: string;
  enum?: string[];
  items?: McpInputSchema;
  properties?: Record<string, McpInputSchema>;
  required?: string[];
  additionalProperties?: false;
}

/**
 * Turns the description the model gets into the JSON Schema of the MCP tool. Objects get `additionalProperties:
 * false` so the client knows unknown fields are refused, as the zod `.strict()` schema refuses them on the server.
 */
export function toInputSchema(schema: AiSchema): McpInputSchema {
  const result: McpInputSchema = { type: schema.type };
  if (schema.description) result.description = schema.description;
  if (schema.enum) result.enum = schema.enum;
  if (schema.items) result.items = toInputSchema(schema.items);
  if (schema.type === 'object') {
    result.properties = Object.fromEntries(
      Object.entries(schema.properties ?? {}).map(([key, value]) => [key, toInputSchema(value)]),
    );
    if (schema.required?.length) result.required = schema.required;
    result.additionalProperties = false;
  }
  return result;
}
