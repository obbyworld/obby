import type React from "react";
import { useEffect, useRef, useState } from "react";
import {
  LIMITS,
  type PageAction,
  type PageForm,
} from "../../../../packages/plugin-sdk";
import { Button } from "../../../lib/modal/components";
import type { Wire, WirePageSection } from "../../../lib/plugins/protocol";
import { runPluginAction } from "../../../lib/plugins/runner";
import { SettingGroup, SettingRow } from "../page/SettingRow";
import { TextArea, TextInput } from "../TextInput";

const Actions: React.FC<{
  pluginKey: string;
  actions: Wire<PageAction>[] | undefined;
}> = ({ pluginKey, actions }) =>
  actions?.length ? (
    <div className="flex flex-wrap gap-2">
      {actions.map(({ label, danger, run }, index) => (
        <Button
          // biome-ignore lint/suspicious/noArrayIndexKey: a plugin may use the same label twice
          key={`${index}:${label}`}
          variant={danger ? "danger" : "secondary"}
          onClick={() => runPluginAction(pluginKey, run)}
        >
          {label}
        </Button>
      ))}
    </div>
  ) : null;

const Form: React.FC<{ pluginKey: string; form: Wire<PageForm> }> = ({
  pluginKey,
  form,
}) => {
  const { fields, submitLabel, run } = form;
  const [typed, setTyped] = useState<Record<string, string>>({});
  const isSubmitted = useRef(false);
  const currentValue = ({ name, value = "" }: (typeof fields)[number]) =>
    typed[name] ?? value;

  // A plugin can redraw its page at any time, so we keep what the user typed
  // until the plugin answers their submit.
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new form object is a new page from the plugin
  useEffect(() => {
    if (!isSubmitted.current) return;
    isSubmitted.current = false;
    setTyped({});
  }, [form]);

  return (
    <form
      className="setting-row flex flex-col gap-3 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        isSubmitted.current = true;
        runPluginAction(
          pluginKey,
          run,
          Object.fromEntries(
            fields.map((field) => [field.name, currentValue(field)]),
          ),
        );
      }}
    >
      {fields.map((field) => {
        const { name, label, multiline } = field;
        const Field = multiline ? TextArea : TextInput;
        return (
          <label key={name} className="flex flex-col gap-1.5 text-sm">
            {label}
            <Field
              className={`field-input ${multiline ? "h-auto min-h-40 py-2 font-mono" : ""}`}
              maxLength={LIMITS.fieldValue}
              value={currentValue(field)}
              onChange={({ target }) => {
                isSubmitted.current = false;
                setTyped((current) => ({ ...current, [name]: target.value }));
              }}
            />
          </label>
        );
      })}
      <Button type="submit" className="self-start">
        {submitLabel}
      </Button>
    </form>
  );
};

// The key follows the title, so a form keeps its text when a section appears above it.
function sectionKey(sections: readonly WirePageSection[], index: number) {
  const { title } = sections[index];
  const earlier = sections.slice(0, index).filter((s) => s.title === title);
  return `${earlier.length}:${title}`;
}

/** What a plugin put on its page, drawn with the app's own components. */
export const PluginContent: React.FC<{
  pluginKey: string;
  sections: readonly WirePageSection[];
}> = ({ pluginKey, sections }) =>
  sections.map(({ title, description, rows, form, actions }, index) => (
    <SettingGroup key={sectionKey(sections, index)} title={title}>
      {description && (
        <p className="px-3 py-2 text-[13px] text-discord-text-muted">
          {description}
        </p>
      )}
      {rows?.map((row, rowIndex) => (
        <SettingRow
          // biome-ignore lint/suspicious/noArrayIndexKey: a plugin may show the same text twice
          key={`${rowIndex}:${row.text}`}
          title={<span className="break-words">{row.text}</span>}
          description={
            row.detail && <span className="break-words">{row.detail}</span>
          }
          control={<Actions pluginKey={pluginKey} actions={row.actions} />}
        />
      ))}
      {form && (
        <Form
          key={form.fields.map(({ name }) => name).join("\n")}
          pluginKey={pluginKey}
          form={form}
        />
      )}
      {actions?.length ? (
        <div className="p-3">
          <Actions pluginKey={pluginKey} actions={actions} />
        </div>
      ) : null}
    </SettingGroup>
  ));
