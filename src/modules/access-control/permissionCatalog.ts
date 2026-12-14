/**
 * @author Buildnexdev <buildnexdev.in>
 * @version 0.0.1
 * @since 14/12/2026
 * @description This file contains the permission catalog for the access control.
 */
import catalogJson from './permissionCatalog.generated.json';

/*
 * This function is used to define the PermissionCatalogPage type.
*/
export type PermissionCatalogPage = {
  pageKey: string;
  pageName: string;
  path?: string;
};

/*
 * This function is used to define the PermissionCatalogSubModule type.
*/
export type PermissionCatalogSubModule = {
  subModuleKey: string;
  subModuleName: string;
  pages: PermissionCatalogPage[];
};

/*
 * This function is used to define the PermissionCatalogModule type.
*/
export type PermissionCatalogModule = {
  moduleKey: string;
  moduleName: string;
  subModules: PermissionCatalogSubModule[];
};

/*
 * This function is used to define the PermissionActionSeed type.
*/
export type PermissionActionSeed = {
  actionKey: string;
  actionName: string;
};

const REPORTISH = new Set(['reports', 'consolidation']);

/*
 * This function is used to define the defaultActionsForModule type.
*/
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

/*
 * This function is used to define the loadPermissionCatalog type.
*/
export const loadPermissionCatalog = (): PermissionCatalogModule[] =>
  catalogJson as PermissionCatalogModule[];

/*
 * This function is used to define the flattenPermissionSeedRows type.
*/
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
