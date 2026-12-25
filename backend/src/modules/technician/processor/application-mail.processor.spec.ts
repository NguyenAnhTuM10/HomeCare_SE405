/** Kiểm thư kết quả theo spec đơn KTV §2: nội dung lấy từ database, lỗi gửi được trả về hàng đợi. */
import type { Job } from 'bullmq';
import { TechnicianApplicationListener } from '../listener/technician-application.listener';
import { APPLICATION_MAIL } from './application-mail.job';
import { ApplicationMailProcessor } from './application-mail.processor';

const applicationId = '00000000-0000-4000-8000-000000000001';
const job = { id: 'mail', name: APPLICATION_MAIL.name, data: { applicationId }, attemptsMade: 0 };
const person = { email: 'tho@example.com', fullName: 'Trần Văn Thợ' };

describe('thư kết quả đơn KTV', () => {
  const applications = { find: jest.fn() };
  const mail = { send: jest.fn() };
  const processor = new ApplicationMailProcessor(applications as never, mail as never);

  beforeEach(() => jest.resetAllMocks());

  it('đơn được duyệt: gửi mã KTV và cách đặt mật khẩu', async () => {
    applications.find.mockResolvedValue({
      ...person,
      status: 'APPROVED',
      technicianCode: 'TECH-017',
    });
    await processor.process(job as unknown as Job);
    expect(applications.find).toHaveBeenCalledWith(applicationId);
    expect(mail.send).toHaveBeenCalledWith({
      to: person.email,
      subject: 'HomeCare đã duyệt đơn kỹ thuật viên',
      text: expect.stringMatching(/TECH-017[\s\S]*Quên mật khẩu/),
    });
  });

  it('đơn bị từ chối: gửi nguyên văn lý do của admin', async () => {
    applications.find.mockResolvedValue({
      ...person,
      status: 'REJECTED',
      rejectReason: 'Gọi 0912 345 678 để bổ sung',
    });
    await processor.process(job as unknown as Job);
    expect(mail.send).toHaveBeenCalledWith(
      expect.objectContaining({
        text: expect.stringContaining('Lý do: Gọi 0912 345 678 để bổ sung'),
      }),
    );
  });

  it('gửi lỗi thì ném ra để hàng đợi thử lại', async () => {
    applications.find.mockResolvedValue({
      ...person,
      status: 'APPROVED',
      technicianCode: 'TECH-017',
    });
    mail.send.mockRejectedValue(new Error('SMTP failed'));
    await expect(processor.process(job as unknown as Job)).rejects.toThrow('SMTP failed');
  });

  it('listener chỉ xếp job với khóa cố định theo đơn, không gửi thư', async () => {
    const queue = { name: APPLICATION_MAIL.queueName, add: jest.fn().mockResolvedValue({}) };
    const listener = new TechnicianApplicationListener(queue as never);
    await listener.onDecided({ applicationId });
    await listener.onDecided({ applicationId });
    const ids = queue.add.mock.calls.map(([, , options]: [string, object, { jobId: string }]) => {
      return options.jobId;
    });
    expect(ids[0]).toContain(applicationId);
    expect(ids[1]).toBe(ids[0]);
    expect(mail.send).not.toHaveBeenCalled();
  });
});
