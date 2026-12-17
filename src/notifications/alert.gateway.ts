import { Logger } from '@nestjs/common';
import {
  OnGatewayInit,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server } from 'socket.io';

/**
 * Gateway WebSocket que difunde el estado en tiempo real a los clientes (front).
 * Reemplaza los nodos "websocket out" de Node-RED. Eventos emitidos:
 *  - `temperature`: snapshot de sensores de temperatura por departamento
 *  - `transfer`: estado decodificado de los PLC de transferencia
 *  - `water`: niveles de tanque/cisterna
 *  - `pressure`: presiones de oxígeno (ambos sensores juntos)
 *  - `liquid`: nivel del tanque de oxígeno líquido (kg), cada captura de cámara
 *  - `co2`: presión de CO2 de Ramos (ambos canales juntos, con corriente y estado)
 *  - `ups`: estado del UPS (resumen + módulos de potencia), cada `upsPoll` y al cambiar el estado
 *  - `fuel`: nivel de combustible (%) de los grupos electrógenos G2/G3, al cambiar y cada `fuelBroadcast`
 *
 * Nota: usa socket.io; el frontend debe conectarse con un cliente soc.io.
 */
@WebSocketGateway({ cors: { origin: '*' } })
export class AlertGateway implements OnGatewayInit {
  private readonly logger = new Logger(AlertGateway.name);
  @WebSocketServer() private server!: Server;

  afterInit(): void {
    this.logger.log('Gateway WebSocket inicializado');
  }

  broadcast(
    event:
      | 'temperature'
      | 'transfer'
      | 'water'
      | 'pressure'
      | 'liquid'
      | 'co2'
      | 'ups'
      | 'fuel',
    payload: unknown,
  ): void {
    this.server?.emit(event, payload);
  }
}
