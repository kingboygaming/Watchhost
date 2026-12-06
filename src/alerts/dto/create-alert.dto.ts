import { IsString, IsNotEmpty, IsInt, Min, IsEnum, IsISO8601, IsOptional, IsBoolean } from 'class-validator';

export enum AlertTypeDto {
  SOS = 'SOS',
  FALL = 'FALL',
  LOW_BATTERY = 'LOW_BATTERY',
  DEVICE_ERROR = 'DEVICE_ERROR',
}

export enum AlertPriorityDto {
  INFO = 'INFO',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  EMERGENCY = 'EMERGENCY',
}

export class CreateAlertDto {
  @IsString()
  @IsNotEmpty()
  deviceId!: string;

  @IsString()
  @IsNotEmpty()
  bootId!: string;

  @IsInt()
  @Min(0)
  eventSequence!: number;

  @IsEnum(AlertTypeDto)
  alertType!: AlertTypeDto;

  @IsEnum(AlertPriorityDto)
  priority!: AlertPriorityDto;

  @IsISO8601()
  eventTimestamp!: string;
}