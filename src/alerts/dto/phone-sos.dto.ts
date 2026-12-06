import { IsString, IsNotEmpty, IsUUID, IsInt, Min, IsISO8601 } from 'class-validator';

export class PhoneSosDto {
  @IsString()
  @IsNotEmpty()
  deviceId!: string;

  @IsUUID()
  originId!: string;

  @IsUUID()
  originEventId!: string;

  @IsInt()
  @Min(0)
  eventSequence!: number;

  @IsISO8601()
  eventTimestamp!: string;
}