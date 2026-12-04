-- Café: quién apartó un pedido, como hash de la IP (auditoría run-final, B5).
-- El tope de bolsas apartadas sin pagar ya no depende solo del correo y el
-- teléfono que escribe el cliente. Nunca se guarda la IP en claro.
ALTER TABLE "coffee_orders" ADD COLUMN "requester_key" TEXT;
