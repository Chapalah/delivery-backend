import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { CustomersModule } from '../customers/customers.module';
import { Note } from './note.entity';
import { NotesController } from './notes.controller';
import { NotesService } from './notes.service';

@Module({
  // CustomersModule — чтобы через CustomersService проверять, что клиент существует
  imports: [TypeOrmModule.forFeature([Note]), CustomersModule],
  controllers: [NotesController],
  providers: [NotesService],
})
export class NotesModule {}
