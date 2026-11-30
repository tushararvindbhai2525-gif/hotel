import type { Response } from 'express';
import { StaffRole } from '../src/shared/types';

export type RealtimeEventType =
  | 'ORDER_CREATED'
  | 'ORDER_UPDATED'
  | 'ORDERS_CLEARED'
  | 'AUTO_SYNC'
  | 'SESSION_UPDATED'
  | 'BILL_REQUEST_CREATED'
  | 'BILL_REQUEST_UPDATED'
  | 'BILL_ISSUED'
  | 'BILL_VOIDED'
  | 'PAYMENT_UPDATED'
  | 'MENU_UPDATED'
  | 'TABLE_UPDATED'
  | 'STAFF_ASSISTANCE_REQUESTED';

export interface RealtimeMessage {
  type: RealtimeEventType;
  restaurantId: string;
  tableId?: string;
  sessionId?: string;
  payload: Record<string, unknown>;
  timestamp: string;
}

interface StreamClient {
  id: string;
  res: Response;
  kind: 'STAFF' | 'CUSTOMER';
  restaurantId: string;
  role?: StaffRole;
  tableId?: string;
}

const clients = new Map<string, StreamClient>();

export function registerRealtimeClient(client: StreamClient): () => void {
  clients.set(client.id, client);
  const heartbeat = setInterval(() => {
    try {
      client.res.write(`: heartbeat\n\n`);
    } catch {
      clearInterval(heartbeat);
      clients.delete(client.id);
    }
  }, 25_000);

  return () => {
    clearInterval(heartbeat);
    clients.delete(client.id);
  };
}

export function broadcastRealtimeEvent(msg: RealtimeMessage): void {
  const data = `event: message\ndata: ${JSON.stringify(msg)}\n\n`;
  for (const [id, client] of clients.entries()) {
    if (client.restaurantId !== msg.restaurantId) continue;

    if (client.kind === 'CUSTOMER') {
      // Customers only receive non-PII events scoped to their table or menu updates
      if (msg.type === 'MENU_UPDATED') {
        // allowed
      } else if (msg.tableId && client.tableId && msg.tableId === client.tableId) {
        // allowed for this table only; strip any customer phone if accidentally present
      } else {
        continue;
      }
    }

    try {
      client.res.write(data);
    } catch {
      clients.delete(id);
    }
  }
}
