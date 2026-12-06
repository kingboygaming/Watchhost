import { WsException } from '@nestjs/websockets';
import { WebsocketGateway } from './websocket.gateway';

describe('WebsocketGateway', () => {
  const jwt = { verify: jest.fn() };
  const auth = { validateUser: jest.fn() };
  const access = { canAccess: jest.fn() };
  let gateway: WebsocketGateway;

  beforeEach(() => {
    jwt.verify.mockReset();
    auth.validateUser.mockReset();
    access.canAccess.mockReset();
    gateway = new WebsocketGateway(jwt as any, auth as any, access as any);
  });

  describe('handshake authentication', () => {
    const captureMiddleware = () => {
      const server = { use: jest.fn() };
      gateway.afterInit(server as any);
      return server.use.mock.calls[0][0];
    };

    const runHandshake = async (socket: any) => {
      const middleware = captureMiddleware();
      const next = jest.fn();
      await new Promise<void>((resolve) => {
        middleware(socket, (error?: Error) => {
          next(error);
          resolve();
        });
      });
      return next;
    };

    it('accepts a valid JWT from socket.handshake.auth', async () => {
      jwt.verify.mockReturnValue({ userId: 'u1' });
      auth.validateUser.mockResolvedValue({ id: 'u1', email: 'u@e.com', role: 'USER' });
      const socket: any = { handshake: { auth: { token: 'jwt' }, headers: {} }, data: {} };
      const next = await runHandshake(socket);

      expect(next).toHaveBeenCalledWith(undefined);
      expect(socket.data.user).toMatchObject({ id: 'u1', role: 'USER' });
    });

    it('accepts a valid bearer token from handshake headers', async () => {
      jwt.verify.mockReturnValue({ userId: 'u1' });
      auth.validateUser.mockResolvedValue({ id: 'u1', email: 'u@e.com', role: 'USER' });
      const socket: any = {
        handshake: { auth: {}, headers: { authorization: 'Bearer jwt' } },
        data: {},
      };
      const next = await runHandshake(socket);

      expect(next).toHaveBeenCalledWith(undefined);
    });

    it('rejects a missing token', async () => {
      const socket: any = { handshake: { auth: {}, headers: {} }, data: {} };
      const next = await runHandshake(socket);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
      expect(jwt.verify).not.toHaveBeenCalled();
    });

    it('rejects an invalid token or deleted user', async () => {
      jwt.verify.mockImplementation(() => {
        throw new Error('bad token');
      });
      const socket: any = { handshake: { auth: { token: 'bad' }, headers: {} }, data: {} };
      const next = await runHandshake(socket);

      expect(next).toHaveBeenCalledWith(expect.any(Error));
    });
  });

  describe('device subscriptions', () => {
    const socketFor = (user?: any): any => ({ id: 'socket-1', data: { user }, join: jest.fn(), leave: jest.fn() });

    it('joins the room for an accessible device', async () => {
      access.canAccess.mockResolvedValue(true);
      const socket = socketFor({ id: 'u1', role: 'USER' });

      await gateway.handleSubscribeDevice(socket, { deviceId: 'D1' });

      expect(access.canAccess).toHaveBeenCalledWith('u1', 'D1');
      expect(socket.join).toHaveBeenCalledWith('device:D1');
    });

    it('rejects a subscription to another user\'s device', async () => {
      access.canAccess.mockResolvedValue(false);
      const socket = socketFor({ id: 'u2', role: 'USER' });

      await expect(gateway.handleSubscribeDevice(socket, { deviceId: 'D1' })).rejects.toThrow(
        WsException,
      );
      expect(socket.join).not.toHaveBeenCalled();
    });

    it('does not authorize an unauthenticated socket', async () => {
      const socket = socketFor(undefined);

      await expect(gateway.handleSubscribeDevice(socket, { deviceId: 'D1' })).rejects.toThrow(
        WsException,
      );
      expect(access.canAccess).not.toHaveBeenCalled();
      expect(socket.join).not.toHaveBeenCalled();
    });

    it('requires authorization to unsubscribe too', async () => {
      access.canAccess.mockResolvedValue(false);
      const socket = socketFor({ id: 'u2', role: 'USER' });

      await expect(gateway.handleUnsubscribeDevice(socket, { deviceId: 'D1' })).rejects.toThrow(
        WsException,
      );
      expect(socket.leave).not.toHaveBeenCalled();
    });
  });

  describe('event delivery', () => {
    let globalEmit: jest.Mock;
    let roomEmit: jest.Mock;
    let to: jest.Mock;

    beforeEach(() => {
      globalEmit = jest.fn();
      roomEmit = jest.fn();
      to = jest.fn(() => ({ emit: roomEmit }));
      gateway.server = { emit: globalEmit, to } as any;
    });

    it('emits health, motion and alert events only to the device room', () => {
      gateway.emitHealthRecordCreated({ deviceId: 'D1', id: 'h1' });
      gateway.emitMotionRecordCreated({ deviceId: 'D1', id: 'm1' });
      gateway.emitAlertCreated({ deviceId: 'D1', id: 'a1' });

      expect(globalEmit).not.toHaveBeenCalled();
      expect(to).toHaveBeenCalledWith('device:D1');
      expect(roomEmit).toHaveBeenCalledTimes(3);
    });

    it('includes the device id in delivery updates and emits only to the room', () => {
      gateway.emitAlertDeliveryUpdated(
        'a1',
        { alertId: 'a1', deliveryState: 'SERVER_ACKNOWLEDGED' },
        'D1',
      );

      expect(globalEmit).not.toHaveBeenCalled();
      expect(to).toHaveBeenCalledWith('device:D1');
      expect(roomEmit).toHaveBeenCalledWith('alert.delivery.updated', {
        alertId: 'a1',
        deliveryState: 'SERVER_ACKNOWLEDGED',
        deviceId: 'D1',
      });
    });
  });
});
