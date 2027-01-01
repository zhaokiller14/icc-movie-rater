import { Module } from '@nestjs/common';
import { EventsGateway } from './events.gateway';

// Single shared gateway instance (it was previously provided in several modules)
@Module({
  providers: [EventsGateway],
  exports: [EventsGateway],
})
export class EventsModule {}
