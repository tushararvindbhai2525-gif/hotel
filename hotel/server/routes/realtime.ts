import crypto from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { parseCookies, verifyGuestSessionCookieValue, verifyStaffSessionToken } from '../auth';
import { registerRealtimeClient } from '../realtime';
import { dbRepo } from '../repository';

export function createRealtimeRouter(): Router {
  const router = Router();

  // SSE Realtime Event Stream (role-scoped for staff, table-scoped for guests)
  router.get('/realtime/stream', async (req: Request, res: Response) => {
    const scope = req.query.scope === 'staff' ? 'staff' : 'customer';

    if (scope === 'staff') {
      const token = typeof req.query.token === 'string' ? req.query.token : '';
      const payload = verifyStaffSessionToken(token);
      if (!payload) {
        res.status(401).json({ error: 'Invalid staff realtime token.' });
        return;
      }
      const staff = await dbRepo.read((db) =>
        db.staff.find((s) => s.id === payload.uid && s.active),
      );
      if (!staff) {
        res.status(401).json({ error: 'Staff not active.' });
        return;
      }

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      res.write(`event: connected\ndata: {"ok":true}\n\n`);

      const cleanup = registerRealtimeClient({
        id: `sse_${crypto.randomBytes(6).toString('hex')}`,
        res,
        kind: 'STAFF',
        restaurantId: staff.restaurantId,
        role: staff.role,
      });
      req.on('close', cleanup);
      return;
    }

    const cookies = parseCookies(req.headers.cookie);
    const guest = cookies.qr_guest_session
      ? verifyGuestSessionCookieValue(cookies.qr_guest_session)
      : null;
    if (!guest) {
      res.status(401).json({ error: 'No guest table session.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    res.write(`event: connected\ndata: {"ok":true}\n\n`);

    const cleanup = registerRealtimeClient({
      id: `sse_${crypto.randomBytes(6).toString('hex')}`,
      res,
      kind: 'CUSTOMER',
      restaurantId: guest.restaurantId,
      tableId: guest.tableId,
    });
    req.on('close', cleanup);
  });

  return router;
}
