import { Injectable } from '@nestjs/common';
import type { ServiceDomain, TechnicianPublic, TechniciansQuery } from '@homecare/shared';
import { TechnicianRepository } from '../repository/technician.repository';
import { toTechnicianPublic } from '../mapper/technician.mapper';

@Injectable()
export class TechnicianDirectoryService {
  constructor(private readonly technicians: TechnicianRepository) {}

  async listPublicTechnicians(query: TechniciansQuery): Promise<TechnicianPublic[]> {
    const profiles = await this.technicians.findActiveBySkill(query.skill);
    return profiles
      .filter((profile) => !query.area || matchesArea(query.area, profile.serviceAreas))
      .map(toTechnicianPublic)
      .slice(0, query.limit);
  }

  /** Public module API used by availability; profile and identity tables stay in this module. */
  async findEligibleTechnicians(skill: ServiceDomain, area: string): Promise<TechnicianPublic[]> {
    const profiles = await this.technicians.findActiveBySkill(skill);
    return profiles
      .filter((profile) => matchesArea(area, profile.serviceAreas))
      .map(toTechnicianPublic);
  }
}

function normalizeArea(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('vi')
    .replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function matchesArea(address: string, serviceAreas: string[]): boolean {
  const normalizedAddress = normalizeArea(address);
  return serviceAreas.some((serviceArea) => {
    const normalizedArea = normalizeArea(serviceArea);
    if (!normalizedArea) return false;
    return (
      normalizedAddress === normalizedArea ||
      normalizedAddress.startsWith(`${normalizedArea} `) ||
      normalizedAddress.endsWith(` ${normalizedArea}`) ||
      normalizedAddress.includes(` ${normalizedArea} `)
    );
  });
}
