import { useEffect, useRef, useState } from "react";
import { AutoComplete, Button, Input } from "antd";
import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import styles from "./MCPHeaderRows.module.less";

/** Frequently used MCP request headers offered as suggestions. */
const COMMON_HEADERS = [
  "Authorization",
  "X-API-Key",
  "api-key",
  "X-Auth-Token",
  "X-Access-Token",
  "X-Goog-Api-Key",
  "X-Tenant-Id",
  "X-Project-Id",
  "X-Workspace-Id",
  "X-Client-Name",
  "CF-Access-Client-Id",
  "CF-Access-Client-Secret",
];

interface HeaderRow {
  id: number;
  name: string;
  value: string;
}

function sameHeaders(a: Record<string, string>, b: Record<string, string>) {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => a[key] === b[key]);
}

function toHeaders(rows: HeaderRow[]): Record<string, string> {
  const headers: Record<string, string> = {};
  rows.forEach((row) => {
    const name = row.name.trim();
    if (name) headers[name] = row.value;
  });
  return headers;
}

/**
 * Editable `KEY: value` rows for remote MCP request headers.
 *
 * Rows start empty; each one pairs a selectable/typable header name with an
 * input for its value. Rows without a name are kept locally so a freshly
 * added row survives typing, but they are never persisted.
 */
export function MCPHeaderRows({
  value,
  onChange,
}: {
  value: Record<string, string>;
  onChange: (next: Record<string, string>) => void;
}) {
  const { t } = useTranslation();
  const sequence = useRef(0);
  const nextId = () => (sequence.current += 1);
  const emitted = useRef(value);
  const [rows, setRows] = useState<HeaderRow[]>(() =>
    Object.entries(value).map(([name, headerValue]) => ({
      id: nextId(),
      name,
      value: headerValue,
    })),
  );

  useEffect(() => {
    if (sameHeaders(emitted.current, value)) return;
    emitted.current = value;
    setRows(
      Object.entries(value).map(([name, headerValue]) => ({
        id: nextId(),
        name,
        value: headerValue,
      })),
    );
  }, [value]);

  const commit = (next: HeaderRow[]) => {
    setRows(next);
    const headers = toHeaders(next);
    if (sameHeaders(headers, emitted.current)) return;
    emitted.current = headers;
    onChange(headers);
  };

  const update = (id: number, patch: Partial<HeaderRow>) =>
    commit(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));

  return (
    <div className={styles.headers}>
      {rows.map((row, index) => (
        <div className={styles.row} key={row.id}>
          <AutoComplete
            className={styles.name}
            aria-label={`${t("mcp.form.headerName")} ${index + 1}`}
            placeholder={t("mcp.form.headerName")}
            value={row.name}
            options={COMMON_HEADERS.map((header) => ({ value: header }))}
            onChange={(next) => update(row.id, { name: String(next ?? "") })}
          />
          <Input
            className={styles.value}
            aria-label={`${t("mcp.form.headerValue")} ${index + 1}`}
            placeholder={t("mcp.form.headerValuePlaceholder")}
            value={row.value}
            onChange={(event) => update(row.id, { value: event.target.value })}
          />
          <Button
            type="text"
            danger
            aria-label={`${t("common.delete")} ${index + 1}`}
            icon={<Trash2 size={16} />}
            onClick={() => commit(rows.filter((item) => item.id !== row.id))}
          />
        </div>
      ))}
      <Button
        type="dashed"
        block
        icon={<Plus size={14} />}
        onClick={() =>
          setRows([...rows, { id: nextId(), name: "", value: "" }])
        }
      >
        {t("mcp.form.addHeader")}
      </Button>
    </div>
  );
}
