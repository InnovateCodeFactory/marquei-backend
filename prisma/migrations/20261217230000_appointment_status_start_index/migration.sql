-- Sustenta a contagem de agendamentos concluídos por janela de data do feed v2.
CREATE INDEX IF NOT EXISTS "idx_appointment_status_start" ON "Appointment"("status", "start_at_utc");
