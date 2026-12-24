import { IsString, IsNotEmpty, IsNumber, Min, Max } from "class-validator";
import { Type } from "class-transformer";

export class UpdateCoverChangeFeeDto {
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100000)
  cover_change_fee!: number;
}

export class UpdateReceivingNumberDto {
  @IsString()
  @IsNotEmpty()
  whatsapp_receiving_number!: string;
}

export class SendWhatsappMessageDto {
  @IsString()
  @IsNotEmpty()
  phone!: string;

  @IsString()
  @IsNotEmpty()
  message!: string;
}
