import catalogJson from './permissionCatalog.generated.json';

export type PermissionCatalogPage = {
  pageKey: string;
  pageName: string;
  path?: string;
};

export type PermissionCatalogSubModule = {
  subModuleKey: string;
  subModuleName: string;
  pages: PermissionCatalogPage[];
};

export type PermissionCatalogModule = {
  moduleKey: string;
  moduleName: string;
  subModules: PermissionCatalogSubModule[];
};

export type PermissionActionSeed = {
  actionKey: string;
  actionName: string;
};

const REPORTISH = new Set(['reports', 'consolidation']);

export const defaultActionsForModule = (moduleKey: string): PermissionActionSeed[] => {
  if (REPORTISH.has(moduleKey)) {
    return [
      { actionKey: 'view', actionName: 'View' },
      { actionKey: 'export', actionName: 'Export' },
      { actionKey: 'print', actionName: 'Print' },
    ];
  }
  return [
    { actionKey: 'view', actionName: 'View' },
    { actionKey: 'add', actionName: 'Add' },
    { actionKey: 'edit', actionName: 'Edit' },
    { actionKey: 'cancel', actionName: 'Cancel' },
    { actionKey: 'delete', actionName: 'Delete' },
  ];
};

export const loadPermissionCatalog = (): PermissionCatalogModule[] =>
  catalogJson as PermissionCatalogModule[];

export const flattenPermissionSeedRows = () => {
  const catalog = loadPermissionCatalog();
  const rows: Array<[string, string, string, string, string, string, string, string, number]> = [];
  let sortOrder = 10;

  for (const module of catalog) {
    for (const subModule of module.subModules) {
      for (const page of subModule.pages) {
        for (const action of defaultActionsForModule(module.moduleKey)) {
          rows.push([
            module.moduleKey,
            module.moduleName,
            subModule.subModuleKey,
            subModule.subModuleName,
            page.pageKey,
            page.pageName,
            action.actionKey,
            action.actionName,
            sortOrder,
          ]);
          sortOrder += 1;
        }
      }
    }
  }

  return rows;
};
