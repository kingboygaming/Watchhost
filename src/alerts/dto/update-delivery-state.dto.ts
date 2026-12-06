import { IsString, IsNotEmpty, IsEnum } from 'class-validator';

export enum DeliveryStateDto {
  DETECTED = 'DETECTED',
  DEVICE_RECORDED = 'DEVICE_RECORDED',
  RECEIVED_BY_PHONE = 'RECEIVED_BY_PHONE',
  SAVED_LOCALLY = 'SAVED_LOCALLY',
  PENDING_SYNC = 'PENDING_SYNC',
  SENT_TO_SERVER = 'SENT_TO_SERVER',
  SERVER_ACKNOWLEDGED = 'SERVER_ACKNOWLEDGED',
  REMOTE_NOTIFICATION_CONFIRMED = 'REMOTE_NOTIFICATION_CONFIRMED',
  DELIVERY_UNKNOWN = 'DELIVERY_UNKNOWN',
  FAILED = 'FAILED',
}

export class UpdateDeliveryStateDto {
  @IsString()
  @IsNotEmpty()
  alertId!: string;

  @IsEnum(DeliveryStateDto)
  deliveryState!: DeliveryStateDto;
}