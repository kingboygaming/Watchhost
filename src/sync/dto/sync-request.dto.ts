import { Type } from 'class-transformer';
import {
  IsString, IsNotEmpty, IsOptional, IsArray, ValidateNested, IsInt, Min,
  IsNumber, IsBoolean, IsEnum, IsISO8601,
} from 'class-validator';

export class SyncHealthRecordDto {
  @IsOptional() @IsString() deviceId?: string;
  @IsString() @IsNotEmpty() bootId!: string;
  @IsInt() @Min(0) sequenceNumber!: number;
  @IsOptional() @IsNumber() heartRateBpm?: number;
  @IsOptional() @IsNumber() spo2Percent?: number;
  @IsInt() @Min(0) signalQuality!: number;
  @IsOptional() @IsNumber() rrIntervalMs?: number;
  @IsBoolean() isValid!: boolean;
  @IsISO8601() recordedAt!: string;
}

export class SyncMotionRecordDto {
  @IsOptional() @IsString() deviceId?: string;
  @IsString() @IsNotEmpty() bootId!: string;
  @IsInt() @Min(0) sequenceNumber!: number;
  @IsNumber() accelX!: number;
  @IsNumber() accelY!: number;
  @IsNumber() accelZ!: number;
  @IsOptional() @IsNumber() gyroX?: number;
  @IsOptional() @IsNumber() gyroY?: number;
  @IsOptional() @IsNumber() gyroZ?: number;
  @IsString() @IsNotEmpty() motionState!: string;
  @IsOptional() @IsInt() eventFlags?: number;
  @IsBoolean() isFallDetected!: boolean;
  @IsISO8601() recordedAt!: string;
}

export class SyncAlertEventDto {
  @IsOptional() @IsString() deviceId?: string;
  @IsString() @IsNotEmpty() bootId!: string;
  @IsInt() @Min(0) eventSequence!: number;
  @IsEnum(['SOS', 'FALL', 'LOW_BATTERY', 'DEVICE_ERROR']) alertType!: string;
  @IsEnum(['INFO', 'MEDIUM', 'HIGH', 'EMERGENCY']) priority!: string;
  @IsISO8601() eventTimestamp!: string;
}

export class SyncRequestDto {
  @IsString()
  @IsNotEmpty()
  deviceId!: string;

  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SyncHealthRecordDto)
  healthRecords?: SyncHealthRecordDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SyncMotionRecordDto)
  motionRecords?: SyncMotionRecordDto[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SyncAlertEventDto)
  alertEvents?: SyncAlertEventDto[];
}