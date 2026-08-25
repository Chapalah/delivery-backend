import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

// Клиент присылает ТОЛЬКО текст.
// author (кто) и createdAt (когда) ставит сервер — их нельзя доверять телу запроса.
export class CreateNoteDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  body: string;
}
