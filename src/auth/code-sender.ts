// Точка расширения для отправки кода: задание требует фиксированный код 0000,
// но интерфейс позволяет подключить реального SMS-провайдера без правки бизнес-логики.
export interface CodeSender {
  send(phone: string, code: string): Promise<void>;
}

export class FixedCodeSender implements CodeSender {
  // Тестовый режим: код 0000 никуда не отправляется, он проверяется на сервере.
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async send(_phone: string, _code: string): Promise<void> {}
}
