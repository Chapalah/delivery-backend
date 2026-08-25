import { IsDateString, IsUUID } from 'class-validator';

export class CreateHandoutDto {
  @IsUUID()
  cityId: string;

  // День выдачи в формате YYYY-MM-DD.
  @IsDateString()
  date: string;
}
