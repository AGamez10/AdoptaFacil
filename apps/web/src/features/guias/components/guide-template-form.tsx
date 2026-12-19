import { useId, useState } from 'react';
import { fillTemplate, type GuideTemplate } from '../../../seo/guides';
import styles from '../pages/guides.module.scss';

/**
 * Plantilla que se llena en el navegador. A propósito no hay `fetch`, ni
 * `localStorage`, ni analítica de lo que se escribe: el texto nunca sale del
 * equipo de la persona, así que no hay datos personales que tratar.
 */
export function GuideTemplateForm({ template }: { template: GuideTemplate }) {
  const baseId = useId();
  const [values, setValues] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);
  const text = fillTemplate(template, values);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    const name = template.title
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    link.download = `${name}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className={styles.template} aria-labelledby={`${baseId}-title`}>
      <h2 id={`${baseId}-title`}>{template.title}</h2>
      <p className={styles.template__note}>
        Lo que escribas se queda en tu navegador: AdoptaFácil no lo recibe ni lo guarda.
      </p>
      <div className={styles.template__grid}>
        {template.fields.map((field) => {
          const id = `${baseId}-${field.key}`;
          const props = {
            id,
            value: values[field.key] ?? '',
            placeholder: field.placeholder,
            autoComplete: 'off',
            onChange: (event: { target: { value: string } }) => {
              setCopied(false);
              setValues((current) => ({ ...current, [field.key]: event.target.value }));
            },
          };
          return (
            <label
              key={field.key}
              htmlFor={id}
              className={field.multiline ? styles.template__wide : undefined}
            >
              <span>{field.label}</span>
              {field.multiline ? (
                <textarea rows={4} {...props} />
              ) : (
                <input type="text" {...props} />
              )}
            </label>
          );
        })}
      </div>
      <pre className={styles.template__preview} aria-label="Vista previa del texto">
        {text}
      </pre>
      <div className={styles.article__links}>
        <button type="button" className={styles.callout__button} onClick={() => void copy()}>
          {copied ? 'Texto copiado' : 'Copiar texto'}
        </button>
        <button type="button" className={styles.template__secondary} onClick={download}>
          Descargar .txt
        </button>
      </div>
    </section>
  );
}
