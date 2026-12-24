/** Kiểm quy tắc nhập đơn KTV theo từng bước và giới hạn của hợp đồng chung. */
import {
  fieldErrors,
  toggleSelection,
  validateApplication,
  validateContact,
  type ApplicationForm,
} from './form';

const valid: ApplicationForm = {
  fullName: 'Thợ Kiểm Thử',
  email: ' THO@example.com ',
  phone: '0912345678',
  skills: ['REPAIR'],
  serviceAreas: ['Quận 7'],
  experienceYears: '0',
};

it('checks only contact fields at step one', () => {
  expect(validateContact({ ...valid, skills: [], serviceAreas: [] })).toEqual({});
  expect(validateContact({ ...valid, email: 'x', phone: '' })).toMatchObject({
    email: expect.any(String),
    phone: expect.any(String),
  });
});

it('normalizes valid input and treats zero years differently from a blank field', () => {
  expect(validateApplication(valid)).toMatchObject({
    success: true,
    data: { experienceYears: 0, email: 'tho@example.com' },
  });
  const invalid = validateApplication({
    ...valid,
    experienceYears: '',
    skills: [],
    serviceAreas: [],
  });
  expect(invalid.success).toBe(false);
  if (!invalid.success)
    expect(Object.keys(fieldErrors(invalid.error.issues))).toEqual([
      'skills',
      'serviceAreas',
      'experienceYears',
    ]);
});

it('toggles multiple choices without duplicates', () => {
  const selected = toggleSelection(['Quận 7'], 'Nhà Bè');
  expect(selected).toEqual(['Quận 7', 'Nhà Bè']);
  expect(toggleSelection(selected, 'Quận 7')).toEqual(['Nhà Bè']);
});
