import { z } from 'zod';
import { randomUUID } from 'node:crypto';

export const MESSAGE_TYPES = ['TASK_ASSIGNMENT', 'TASK_STATUS_UPDATE', 'ASSET_REQUEST', 'CLARIFICATION_REQUEST'] as const;
export type MessageType = (typeof MESSAGE_TYPES)[number];

export const TOPIC_TASK_ASSIGNMENT = 'TASK_ASSIGNMENT';
export const TOPIC_TASK_STATUS_UPDATE = 'TASK_STATUS_UPDATE';
export const TOPIC_ASSET_REQUEST = 'ASSET_REQUEST';
export const TOPIC_CLARIFICATION_REQUEST = 'CLARIFICATION_REQUEST';
export const TOPIC_ESCALATION_REQUIRED = 'escalation_required';

const EnvelopeCommon = {
  message_id: z.string().uuid(),
  timestamp: z.string().datetime(),
  sender_id: z.string().min(1),
  recipient_id: z.string().min(1),
};

export const TaskAssignmentPayloadSchema = z.object({
  task_id: z.string().min(1),
  module: z.string().min(1),
  description: z.string(),
  dependencies_outputs: z.record(z.string(), z.string()),
  expected_deliverables: z.array(z.string()),
  context_paths: z.array(z.string()).optional(),
});

export const TaskStatusUpdatePayloadSchema = z.object({
  task_id: z.string().min(1),
  status: z.enum(['IN_PROGRESS', 'COMPLETED', 'FAILED']),
  progress_pct: z.number().min(0).max(100).optional(),
  error_log: z.string().optional(),
  artifacts: z.array(z.string()).optional(),
});

export const AssetRequestPayloadSchema = z.object({
  request_id: z.string().min(1),
  asset_type: z.string().min(1),
  prompt: z.string(),
  constraints: z.record(z.string(), z.unknown()).optional(),
});

export const ClarificationRequestPayloadSchema = z.object({
  task_id: z.string().min(1),
  question: z.string().min(1),
  options: z.array(z.string()).optional(),
});

export const MessageEnvelopeSchema = z.discriminatedUnion('message_type', [
  z.object({ ...EnvelopeCommon, message_type: z.literal('TASK_ASSIGNMENT'), payload: TaskAssignmentPayloadSchema }),
  z.object({ ...EnvelopeCommon, message_type: z.literal('TASK_STATUS_UPDATE'), payload: TaskStatusUpdatePayloadSchema }),
  z.object({ ...EnvelopeCommon, message_type: z.literal('ASSET_REQUEST'), payload: AssetRequestPayloadSchema }),
  z.object({ ...EnvelopeCommon, message_type: z.literal('CLARIFICATION_REQUEST'), payload: ClarificationRequestPayloadSchema }),
]);

export type TaskAssignmentPayload = z.infer<typeof TaskAssignmentPayloadSchema>;
export type TaskStatusUpdatePayload = z.infer<typeof TaskStatusUpdatePayloadSchema>;
export type AssetRequestPayload = z.infer<typeof AssetRequestPayloadSchema>;
export type ClarificationRequestPayload = z.infer<typeof ClarificationRequestPayloadSchema>;
export type MessageEnvelope = z.infer<typeof MessageEnvelopeSchema>;

export type EnvelopePayloadMap = {
  TASK_ASSIGNMENT: TaskAssignmentPayload;
  TASK_STATUS_UPDATE: TaskStatusUpdatePayload;
  ASSET_REQUEST: AssetRequestPayload;
  CLARIFICATION_REQUEST: ClarificationRequestPayload;
};

export class ProtocolError extends Error {
  constructor(message: string, public readonly issues?: unknown) {
    super(message);
    this.name = 'ProtocolError';
  }
}

export function makeEnvelope<K extends MessageType>(
  message_type: K,
  sender_id: string,
  recipient_id: string,
  payload: EnvelopePayloadMap[K],
): MessageEnvelope {
  return MessageEnvelopeSchema.parse({
    message_id: randomUUID(),
    timestamp: new Date().toISOString(),
    sender_id,
    recipient_id,
    message_type,
    payload,
  }) as MessageEnvelope;
}

export function encodeMessage(envelope: MessageEnvelope): string {
  const result = MessageEnvelopeSchema.safeParse(envelope);
  if (!result.success) {
    throw new ProtocolError('encodeMessage rejected envelope', result.error.issues);
  }
  return JSON.stringify(result.data);
}

export function decodeMessage(raw: string): MessageEnvelope {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ProtocolError('decodeMessage: input is not valid JSON');
  }
  const result = MessageEnvelopeSchema.safeParse(parsed);
  if (!result.success) {
    throw new ProtocolError('decodeMessage: envelope failed schema validation', result.error.issues);
  }
  return result.data;
}

export function safeParseEnvelope(raw: unknown): MessageEnvelope | null {
  const result = MessageEnvelopeSchema.safeParse(raw);
  return result.success ? result.data : null;
}
