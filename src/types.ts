export interface BaseOption {
  token: string;
  name: string;
}

export interface TableOption {
  id: string;
  name: string;
}

export interface SelectOptionItem {
  id: string;
  name: string;
  color?: number;
}

export interface FieldOption {
  id: string;
  name: string;
  type: number;
  isPrimary?: boolean;
  property?: Record<string, any> | null;
  options?: SelectOptionItem[];
}

export interface UserItem {
  id: string;
  name: string;
  enName?: string;
}

export interface ColumnDisplayConfig {
  fieldId: string;
  alias?: string;
}

export type FilterOperator = 'contains' | 'not_contains' | 'is' | 'is_not' | 'is_empty' | 'is_not_empty';

export interface FilterRule {
  id: string;
  fieldId: string;
  operator: FilterOperator;
  value: string;
}

export interface SortRule {
  fieldId: string;
  order: 'asc' | 'desc';
}

export interface WorkspacePermissions {
  canAddDetail: boolean;
  canEditDetail: boolean;
  detailReadable: boolean;
  detailPermissionError?: string;
}

export interface GenericRecord {
  recordId: string;
  fields: Record<string, any>;
  displayMap: Record<string, string>;
  linkedIds: string[];
}

export interface UniversalTwoTableConfig {
  configVersion?: number;
  baseToken?: string;
  // Tables & relation
  masterTableId: string;
  detailTableId: string;
  masterLinkFieldId: string;
  detailLinkFieldId: string;
  // Titles & button
  masterTitle: string;
  masterSubtitle: string;
  detailTitle: string;
  enableAddDetail: boolean;
  addButtonText: string;
  // Master display
  masterColumns: ColumnDisplayConfig[];
  masterTitleFieldId: string;
  masterSubFieldId: string;
  // Detail card display
  detailTitleFieldId: string;
  detailTagFieldId: string;
  detailCheckboxFieldId: string;
  detailFields: ColumnDisplayConfig[];
  // Layout & sizing
  detailPanelWidth?: number;
  detailGridColumns?: 2 | 3 | 4;
  masterColumnWidths?: Record<string, number>;
  // Add & Edit form fields
  addFormFieldIds: string[];
  enableEditDetail?: boolean;
  editableDetailFieldIds?: string[];
  // Toolbar search & filters
  searchFieldIds: string[];
  searchPlaceholder: string;
  detailSearchFieldIds: string[];
  detailSearchPlaceholder: string;
  filterFieldIds: string[];
  enableLinkedFilter: boolean;
  linkedFilterLabel: string;
}

// Legacy aliases for backwards compatibility if old files remain in repository
export type ProjectRecord = any;
export type ResourceRecord = any;
export type NewResourcePayload = any;
export type PluginMappingConfig = any;
