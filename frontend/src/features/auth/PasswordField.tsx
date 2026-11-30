import { useId, useState, type ComponentProps } from 'react'
import { Eye, EyeSlash } from '@phosphor-icons/react'
import { ValidatedInput } from '../../components/InlineForm'

type Props = Omit<ComponentProps<typeof ValidatedInput>, 'type' | 'className' | 'id'>

export function PasswordField({ validationLabel, disabled, ...props }: Props) {
  const id = useId()
  const [visible, setVisible] = useState(false)
  const action = visible ? '숨기기' : '보기'

  return <div className="field">
    <label htmlFor={id}>{validationLabel}</label>
    <div className="password-field">
      <ValidatedInput {...props} id={id} className="input" validationLabel={validationLabel}
        type={visible ? 'text' : 'password'} disabled={disabled} spellCheck={false} autoCapitalize="none"
        data-password-field="" />
      <button type="button" className="password-toggle" aria-controls={id} aria-label={`${validationLabel} ${action}`}
        disabled={disabled} onClick={() => setVisible(value => !value)}>
        {visible ? <EyeSlash size={20} aria-hidden /> : <Eye size={20} aria-hidden />}
      </button>
    </div>
  </div>
}
