import { Global, Logger, Module } from "@nestjs/common";
import { WebSocketGateway, WebSocketServer } from "@nestjs/websockets";
import type { Server } from "socket.io";

export interface SagaBroadcastPayload {
  intentId: string;
  ownerAddress: string;
  state: string;
  step: string;
  message: string;
  timestampMs: number;
}

@WebSocketGateway({
  namespace: "/v1/stream",
  cors: { origin: "*" },
})
export class SagaStreamGateway {
  private readonly logger = new Logger(SagaStreamGateway.name);

  @WebSocketServer()
  server?: Server;

  emitSagaUpdate(payload: SagaBroadcastPayload) {
    this.logger.debug(`WS saga_update ${payload.intentId} -> ${payload.state}`);
    this.server?.emit("saga_update", payload);
    this.server?.to(`owner:${payload.ownerAddress}`).emit("owner_saga_update", payload);
  }

  emitBid(intentId: string, bid: unknown) {
    this.server?.emit("solver_bid", { intentId, bid });
  }

  emitParityAlert(alert: { chain: string; mismatches: string[]; observedAtMs: number }) {
    this.server?.emit("parity_alert", alert);
  }
}

@Global()
@Module({
  providers: [SagaStreamGateway],
  exports: [SagaStreamGateway],
})
export class RealtimeModule {}
