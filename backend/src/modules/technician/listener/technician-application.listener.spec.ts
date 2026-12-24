/** Kiểm thư kết quả theo spec đơn KTV §2 và lỗi chuyển lại cho outbox. */
import { TechnicianApplicationListener } from './technician-application.listener';

describe('TechnicianApplicationListener', () => {
  const event = { applicationId: '00000000-0000-4000-8000-000000000001' };
  const email = 'tho@example.com';
  const applications = { find: jest.fn() };
  const mail = { send: jest.fn() };
  const listener = new TechnicianApplicationListener(applications as never, mail as never);

  beforeEach(() => {
    jest.resetAllMocks();
  });

  it('reads the decision from the database and sends setup instructions', async () => {
    applications.find.mockResolvedValue({ status: 'APPROVED', email, technicianCode: 'TECH-017' });
    await listener.onDecided(event);
    expect(applications.find).toHaveBeenCalledWith(event.applicationId);
    expect(mail.send).toHaveBeenCalledWith({
      to: email,
      subject: 'HomeCare đã duyệt đơn kỹ thuật viên',
      text: expect.stringMatching(/TECH-017[\s\S]*Quên mật khẩu/),
    });
  });

  it('sends a rejection as plain text without phone contacts in the reason', async () => {
    applications.find.mockResolvedValue({
      status: 'REJECTED',
      email,
      rejectReason: '<b>Liên hệ 0912 345 678</b>',
    });
    await listener.onDecided(event);
    expect(mail.send).toHaveBeenCalledWith({
      to: email,
      subject: 'Kết quả đơn đăng ký kỹ thuật viên HomeCare',
      text: expect.stringContaining('Lý do: <b>Liên hệ •••••</b>'),
    });
  });

  it('propagates mail delivery failure for a retry', async () => {
    applications.find.mockResolvedValue({ status: 'APPROVED', email, technicianCode: 'TECH-017' });
    mail.send.mockRejectedValue(new Error('SMTP failed'));
    await expect(listener.onDecided(event)).rejects.toThrow('SMTP failed');
  });
});
