import type { ServiceDomain, TechnicianPublic } from '@homecare/shared';

type TechnicianProfileRow = {
  userId: string;
  skills: ServiceDomain[];
  serviceAreas: string[];
  experienceYears: number;
  rating: number;
  completedJobs: number;
  user: { fullName: string };
};

export function toTechnicianPublic(profile: TechnicianProfileRow): TechnicianPublic {
  const specialtyLabels: Record<ServiceDomain, string> = {
    CLEANING: 'Vệ sinh',
    REPAIR: 'Sửa chữa',
    APPLIANCE: 'Thiết bị gia dụng',
    // Spec resale §9: hiển thị tên tiếng Việt cho kỹ năng mới.
    INSPECTION: 'Kiểm định',
  };
  return {
    id: profile.userId,
    name: profile.user.fullName,
    domains: profile.skills,
    specialty: profile.skills.map((skill) => specialtyLabels[skill]).join(' & '),
    distance: null,
    area: profile.serviceAreas.join(', '),
    experience: `${profile.experienceYears} năm kinh nghiệm`,
    jobs: profile.completedJobs,
    skills: profile.skills,
    serviceAreas: profile.serviceAreas,
    experienceYears: profile.experienceYears,
    rating: profile.rating,
    completedJobs: profile.completedJobs,
  };
}
