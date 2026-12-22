import React, { useEffect, useMemo, useState } from 'react';
import { FieldType } from '@lark-base-open/js-sdk';
import {
  Checkbox,
  Input,
  InputNumber,
  Modal,
  Select,
  Tag,
  TextArea,
  Typography
} from '@douyinfe/semi-ui';
import { FieldOption, GenericRecord, UniversalTwoTableConfig, UserItem } from '../types';
import { EDITABLE_FIELD_TYPES } from '../services/bitableService';
import { toInputDate } from '../utils/format';

interface Props {
  visible: boolean;
  mode: 'add' | 'edit';
  config: UniversalTwoTableConfig;
  masterRecord: GenericRecord;
  masterTitleText: string;
  initialRecord?: GenericRecord | null;
  detailFields: FieldOption[];
  knownUsers: UserItem[];
  submitting: boolean;
  onClose: () => void;
  onSubmit: (valuesByFieldId: Record<string, any>) => Promise<void>;
}

function extractInitialFieldValue(field: FieldOption, record: GenericRecord): any {
  const raw = record.fields?.[field.id];
  const display = record.displayMap?.[field.id] || '';

  if (field.type === FieldType.Checkbox) {
    return Boolean(raw);
  }
  if (field.type === FieldType.DateTime) {
    if (typeof raw === 'number' && !Number.isNaN(raw)) {
      return toInputDate(new Date(raw));
    }
    if (typeof raw === 'string' && /^\d{10,13}$/.test(raw.trim())) {
      const n = Number(raw.trim());
      return toInputDate(new Date(n < 1e12 ? n * 1000 : n));
    }
    return '';
  }
  if (field.type === FieldType.Number) {
    if (raw === null || raw === undefined || raw === '') return '';
    const n = Number(raw);
    return Number.isNaN(n) ? '' : n;
  }
  if (field.type === FieldType.SingleSelect) {
    if (raw && typeof raw === 'object' && 'id' in raw) {
      return String(raw.id || '');
    }
    const text =
      raw && typeof raw === 'object' && 'text' in raw ? String(raw.text || '') : display;
    const hit = (field.options || []).find((o) => o.id === text || o.name === text);
    return hit ? hit.id : '';
  }
  if (field.type === FieldType.MultiSelect) {
    const arr = Array.isArray(raw) ? raw : [];
    const ids: string[] = [];
    for (const item of arr) {
      if (item && typeof item === 'object' && 'id' in item && item.id) {
        ids.push(String(item.id));
      } else {
        const t = typeof item === 'string' ? item : String(item?.text || '');
        const hit = (field.options || []).find((o) => o.id === t || o.name === t);
        if (hit) ids.push(hit.id);
      }
    }
    return ids;
  }
  if (field.type === FieldType.User) {
    const first = Array.isArray(raw) ? raw[0] : raw;
    if (first && typeof first === 'object' && first.id) {
      return {
        id: String(first.id),
        name: String(first.name || first.enName || first.en_name || first.id)
      };
    }
    return '';
  }
  if (Array.isArray(raw)) {
    return raw
      .map((seg: any) => (typeof seg === 'string' ? seg : seg?.text || seg?.link || ''))
      .join('');
  }
  if (raw && typeof raw === 'object' && 'text' in raw) {
    return String(raw.text || '');
  }
  return display;
}

export const DynamicAddModal: React.FC<Props> = ({
  visible,
  mode,
  config,
  masterTitleText,
  initialRecord,
  detailFields,
  knownUsers,
  submitting,
  onClose,
  onSubmit
}) => {
  const isEdit = mode === 'edit';

  const formFields = useMemo(() => {
    const map = new Map(detailFields.map((f) => [f.id, f]));
    if (isEdit) {
      const configured = Array.isArray(config.editableDetailFieldIds)
        ? config.editableDetailFieldIds
        : [];
      return configured
        .map((id) => map.get(id))
        .filter((f): f is FieldOption => Boolean(f && EDITABLE_FIELD_TYPES.has(f.type)));
    }
    const picked = config.addFormFieldIds
      .map((id) => map.get(id))
      .filter((f): f is FieldOption => Boolean(f && EDITABLE_FIELD_TYPES.has(f.type)));
    if (picked.length > 0) return picked;
    return detailFields.filter((f) => EDITABLE_FIELD_TYPES.has(f.type)).slice(0, 6);
  }, [isEdit, config.addFormFieldIds, config.editableDetailFieldIds, detailFields]);

  // In edit mode, summarize displayed card fields that are configured as read-only
  const readOnlySummary = useMemo(() => {
    if (!isEdit || !initialRecord) return [];
    const editableIds = new Set(formFields.map((f) => f.id));
    const map = new Map(detailFields.map((f) => [f.id, f]));
    const seen = new Set<string>();
    const items: Array<{ id: string; label: string; val: string }> = [];

    const pushField = (fid?: string, alias?: string) => {
      if (!fid || editableIds.has(fid) || seen.has(fid)) return;
      const meta = map.get(fid);
      if (!meta) return;
      seen.add(fid);
      items.push({
        id: fid,
        label: (alias && alias.trim()) || meta.name,
        val: initialRecord.displayMap[fid] || '—'
      });
    };

    pushField(config.detailTitleFieldId);
    pushField(config.detailTagFieldId);
    for (const col of config.detailFields) {
      pushField(col.fieldId, col.alias);
    }
    return items;
  }, [isEdit, initialRecord, formFields, detailFields, config]);

  const [values, setValues] = useState<Record<string, any>>({});
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) return;
    setError('');
    const init: Record<string, any> = {};
    if (isEdit && initialRecord) {
      for (const f of formFields) {
        init[f.id] = extractInitialFieldValue(f, initialRecord);
      }
    } else {
      for (const f of formFields) {
        if (f.type === FieldType.DateTime) {
          init[f.id] = toInputDate(new Date());
        } else if (f.type === FieldType.Checkbox) {
          init[f.id] = false;
        } else if (f.type === FieldType.MultiSelect) {
          init[f.id] = [];
        } else {
          init[f.id] = '';
        }
      }
    }
    setValues(init);
  }, [visible, isEdit, initialRecord?.recordId, formFields]);

  const setFieldValue = (fieldId: string, val: any) => {
    setValues((prev) => ({ ...prev, [fieldId]: val }));
  };

  const handleOk = async () => {
    setError('');
    try {
      await onSubmit(values);
    } catch (err: any) {
      setError(err?.message || '写入失败，请检查多维表格编辑权限');
    }
  };

  const modalTitle = isEdit
    ? `编辑${config.detailTitle || '记录'}`
    : config.addButtonText || '新增记录';

  return (
    <Modal
      visible={visible}
      title={modalTitle}
      onCancel={onClose}
      onOk={handleOk}
      okText={isEdit ? '保存修改' : '确认提交'}
      cancelText="取消"
      okButtonProps={{ disabled: formFields.length === 0 }}
      confirmLoading={submitting}
      width={520}
      centered
      maskClosable
    >
      <Typography.Text type="tertiary" size="small" style={{ display: 'block', marginBottom: 14 }}>
        {isEdit
          ? `所属${config.masterTitle || '主表'}：${masterTitleText || '当前选中记录'}（仅展示已开启可编辑的字段）`
          : `将自动关联至：${masterTitleText || '当前选中记录'}`}
      </Typography.Text>

      {formFields.length === 0 ? (
        <Typography.Text type="tertiary">
          {isEdit
            ? '当前未配置允许编辑的字段，请在插件配置「筛选与按钮」中勾选可编辑字段。'
            : '未配置可编辑的新增字段，请在插件配置「筛选与按钮」中勾选。'}
        </Typography.Text>
      ) : (
        <div className="semi-dynamic-form">
          {formFields.map((field) => {
            const val = values[field.id];
            const isLongText =
              field.type === FieldType.Text &&
              /备注|说明|详情|内容|描述|原因|计划/.test(field.name);

            const userOptions =
              field.type === FieldType.User
                ? (() => {
                    const list = knownUsers.map((u) => ({ value: u.id, label: u.name }));
                    if (val?.id && !list.some((o) => o.value === val.id)) {
                      list.unshift({ value: val.id, label: val.name || val.id });
                    }
                    return list;
                  })()
                : [];

            return (
              <div key={field.id} className="semi-field-row">
                <div className="semi-field-label">{field.name}</div>

                {field.type === FieldType.Checkbox ? (
                  <Checkbox
                    checked={Boolean(val)}
                    onChange={(e) => setFieldValue(field.id, e.target.checked)}
                  >
                    是
                  </Checkbox>
                ) : field.type === FieldType.DateTime ? (
                  <Input
                    type="date"
                    value={val || ''}
                    onChange={(v) => setFieldValue(field.id, v)}
                  />
                ) : field.type === FieldType.Number ? (
                  <InputNumber
                    style={{ width: '100%' }}
                    placeholder={`请输入${field.name}`}
                    value={val === '' || val === undefined ? undefined : Number(val)}
                    onChange={(v) => setFieldValue(field.id, v === '' || v === null ? '' : v)}
                  />
                ) : field.type === FieldType.SingleSelect ? (
                  <Select
                    filter
                    showClear
                    style={{ width: '100%' }}
                    placeholder={`请选择${field.name}`}
                    value={val || undefined}
                    onChange={(v) => setFieldValue(field.id, v || '')}
                    optionList={(field.options || []).map((opt) => ({
                      value: opt.id,
                      label: opt.name
                    }))}
                  />
                ) : field.type === FieldType.MultiSelect ? (
                  <Select
                    multiple
                    filter
                    showClear
                    style={{ width: '100%' }}
                    placeholder={`请选择${field.name}`}
                    value={Array.isArray(val) ? val : []}
                    onChange={(v) => setFieldValue(field.id, Array.isArray(v) ? v : [])}
                    optionList={(field.options || []).map((opt) => ({
                      value: opt.id,
                      label: opt.name
                    }))}
                  />
                ) : field.type === FieldType.User ? (
                  <Select
                    filter
                    showClear
                    style={{ width: '100%' }}
                    placeholder={
                      userOptions.length > 0 ? `请选择${field.name}` : '暂无可选人员（可留空）'
                    }
                    value={val?.id || undefined}
                    onChange={(v) => {
                      const hit = userOptions.find((u) => u.value === v);
                      setFieldValue(field.id, hit ? { id: hit.value, name: hit.label } : '');
                    }}
                    optionList={userOptions}
                  />
                ) : isLongText ? (
                  <TextArea
                    rows={2}
                    placeholder={`请输入${field.name}`}
                    value={val || ''}
                    onChange={(v) => setFieldValue(field.id, v)}
                  />
                ) : (
                  <Input
                    placeholder={`请输入${field.name}`}
                    value={val || ''}
                    onChange={(v) => setFieldValue(field.id, v)}
                  />
                )}
              </div>
            );
          })}

          {isEdit && readOnlySummary.length > 0 && (
            <div className="readonly-preview-box">
              <div className="readonly-preview-title">
                <span>以下字段已设为不可编辑（只读）</span>
                <Tag size="small" color="grey">
                  只读
                </Tag>
              </div>
              <div className="readonly-preview-grid">
                {readOnlySummary.map((item) => (
                  <div key={item.id} className="readonly-preview-item">
                    <span className="readonly-preview-label">{item.label}</span>
                    <span className="readonly-preview-val">{item.val}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {error && (
        <Typography.Text type="danger" size="small" style={{ display: 'block', marginTop: 10 }}>
          {error}
        </Typography.Text>
      )}
    </Modal>
  );
};
