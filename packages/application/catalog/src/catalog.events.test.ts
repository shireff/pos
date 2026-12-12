import { describe, it, expect } from 'vitest';
import { Category } from '@packages/domain-catalog';
import { UnitOfMeasure } from '@packages/domain-catalog';
import type { DomainEventBase } from '@packages/shared-kernel';
import type { DomainEventPublisher } from '@packages/application-sync';
import {
  CreateCategoryUseCase,
  UpdateCategoryUseCase,
  DeleteCategoryUseCase,
  ReorderCategoryUseCase,
  CreateUnitUseCase,
  UpdateUnitUseCase,
} from './use-cases';
import type { CategoryRepository, CompanyUnitRepository, ProductRepository } from './ports';

const name = { ar: 'مشروبات', en: 'Drinks' };

function recordingPublisher(): DomainEventPublisher & { published: string[] } {
  const published: string[] = [];
  return {
    published,
    async publish(events: readonly DomainEventBase[]) {
      for (const event of events) {
        published.push(`${event.constructor.name}:${event.aggregateId}`);
      }
    },
  };
}

function categoryRepo(initial: Category[] = []): CategoryRepository {
  const all = [...initial];
  return {
    async findById(id: string) {
      return all.find((c) => c.id === id) ?? null;
    },
    async findAll() {
      return all;
    },
    async findChildren(parentId: string | null) {
      return all.filter((c) => c.parentId === parentId);
    },
    async findByPath(prefix: string) {
      return all.filter((c) => c.path.startsWith(prefix));
    },
    async hasActiveProducts() {
      return false;
    },
    async save(category: Category) {
      const index = all.findIndex((c) => c.id === category.id);
      if (index >= 0) all[index] = category;
      else all.push(category);
    },
    async saveAll(categories: Category[]) {
      for (const category of categories) {
        const index = all.findIndex((c) => c.id === category.id);
        if (index >= 0) all[index] = category;
        else all.push(category);
      }
    },
  };
}

function unitRepo(initial: UnitOfMeasure[] = []): CompanyUnitRepository {
  const all = [...initial];
  return {
    async findById(id: string) {
      return all.find((u) => u.id === id) ?? null;
    },
    async findAll() {
      return all;
    },
    async existsByAbbreviation() {
      return false;
    },
    async hasActiveProductReferences() {
      return false;
    },
    async save(unit: UnitOfMeasure) {
      const index = all.findIndex((u) => u.id === unit.id);
      if (index >= 0) all[index] = unit;
      else all.push(unit);
    },
  };
}

const noProducts = { hasActiveProducts: async () => false } as unknown as ProductRepository;

describe('Categories & Units publish their lifecycle events', () => {
  it('CreateCategoryUseCase publishes CategoryCreated', async () => {
    const publisher = recordingPublisher();
    const useCase = new CreateCategoryUseCase(categoryRepo(), publisher);

    const { category } = await useCase.execute({ companyId: 'c1', name });

    expect(publisher.published).toEqual([`CategoryCreated:${category.id}`]);
  });

  it('UpdateCategoryUseCase publishes CategoryUpdated with the changed fields', async () => {
    const category = Category.create({
      companyId: 'c1',
      name,
      parentId: null,
      sortOrder: 0,
      level: 0,
      path: 'cat-1',
    });
    const publisher = recordingPublisher();
    const useCase = new UpdateCategoryUseCase(categoryRepo([category]), publisher);

    await useCase.execute({ companyId: 'c1', categoryId: category.id, name: { ar: 'مياه', en: 'Water' } });

    expect(publisher.published).toEqual([`CategoryUpdated:${category.id}`]);
  });

  it('DeleteCategoryUseCase publishes CategoryDeleted with the archived count', async () => {
    const category = Category.create({
      companyId: 'c1',
      name,
      parentId: null,
      sortOrder: 0,
      level: 0,
      path: 'cat-1',
    });
    const publisher = recordingPublisher();
    const useCase = new DeleteCategoryUseCase(categoryRepo([category]), noProducts, publisher);

    const result = await useCase.execute({ companyId: 'c1', categoryId: category.id });

    expect(result.archivedCount).toBeGreaterThan(0);
    expect(publisher.published).toEqual([`CategoryDeleted:${category.id}`]);
  });

  it('ReorderCategoryUseCase publishes CategoryReordered', async () => {
    const category = Category.create({
      companyId: 'c1',
      name,
      parentId: null,
      sortOrder: 0,
      level: 0,
      path: 'cat-1',
    });
    const publisher = recordingPublisher();
    const useCase = new ReorderCategoryUseCase(categoryRepo([category]), publisher);

    await useCase.execute({ companyId: 'c1', categoryId: category.id, newParentId: null, sortOrder: 3 });

    expect(publisher.published).toEqual([`CategoryReordered:${category.id}`]);
  });

  it('CreateUnitUseCase publishes UnitCreated', async () => {
    const publisher = recordingPublisher();
    const useCase = new CreateUnitUseCase(unitRepo(), publisher);

    const { unit } = await useCase.execute({
      companyId: 'c1',
      name: { ar: 'كيلو', en: 'Kilogram' },
      abbreviation: 'kg',
      conversionFactorToBase: 1,
      isBaseUnit: true,
    });

    expect(publisher.published).toEqual([`UnitCreated:${unit.id}`]);
  });

  it('UpdateUnitUseCase publishes UnitUpdated', async () => {
    const unit = UnitOfMeasure.reconstitute({
      id: 'u-1',
      productId: 'c1',
      unitName: 'kg',
      conversionFactorToBase: 1,
      isBaseUnit: true,
    });
    const publisher = recordingPublisher();
    const useCase = new UpdateUnitUseCase(unitRepo([unit]), publisher);

    await useCase.execute({ companyId: 'c1', unitId: 'u-1', abbreviation: 'kgs' });

    expect(publisher.published).toEqual(['UnitUpdated:u-1']);
  });

  it('publishes nothing when no publisher is wired', async () => {
    const publisher = recordingPublisher();
    const useCase = new CreateCategoryUseCase(categoryRepo());

    await useCase.execute({ companyId: 'c1', name });

    expect(publisher.published).toEqual([]);
  });
});
