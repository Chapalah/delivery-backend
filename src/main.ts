import {
  ClassSerializerInterceptor,
  Logger,
  ValidationPipe,
} from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // Валидация входящих DTO по декораторам class-validator.
  // whitelist срезает лишние поля, transform приводит типы (query/param -> number и т.д.)
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  // Сериализация ответов: уважает @Exclude() в сущностях.
  // Благодаря этому password (@Exclude в User) никогда не попадёт в JSON-ответ.
  app.useGlobalInterceptors(new ClassSerializerInterceptor(app.get(Reflector)));

  // Swagger / OpenAPI. UI: /docs, JSON-схема: /docs-json
  const swaggerConfig = new DocumentBuilder()
    .setTitle('Delivery Backend API')
    .setDescription(
      'NestJS + PostgreSQL. Заказы, пользователи, авторизация (JWT + роли).',
    )
    .setVersion('1.0')
    // Кнопка "Authorize" в UI — вставляешь JWT и дёргаешь защищённые роуты
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup('docs', app, document, {
    // токен не слетает при перезагрузке страницы Swagger
    swaggerOptions: { persistAuthorization: true },
  });

  const port = process.env.PORT ?? 3000;
  await app.listen(port);
  Logger.log(`🚀 Delivery backend поднялся на http://localhost:${port}`, 'Bootstrap');
  Logger.log(`📚 Swagger UI: http://localhost:${port}/docs`, 'Bootstrap');
}
bootstrap();
