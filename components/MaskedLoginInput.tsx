import React from 'react';

interface MaskedLoginInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'value'> {
  value: string;
  maskChar?: string;
  centered?: boolean;
  maskClassName?: string;
}

/**
 * Password/code input that renders inputted characters strictly as asterisks (****)
 * while preserving native <input type="password"> semantics, keyboard entry, paste, and autofill.
 */
const MaskedLoginInput: React.FC<MaskedLoginInputProps> = ({
  value,
  maskChar = '*',
  centered = false,
  className = '',
  maskClassName = '',
  placeholder = '****',
  style,
  ...rest
}) => {
  const stringValue = String(value ?? '');
  const maskedText = maskChar.repeat(stringValue.length);

  return (
    <div className="relative w-full">
      {stringValue.length > 0 && (
        <span
          aria-hidden="true"
          style={style}
          className={`pointer-events-none select-none absolute inset-0 flex items-center overflow-hidden whitespace-nowrap ${
            centered ? 'justify-center' : 'justify-start'
          } ${maskClassName || className} !bg-transparent !border-transparent !ring-0 !shadow-none`}
        >
          {maskedText}
        </span>
      )}
      <input
        {...rest}
        type="password"
        value={stringValue}
        placeholder={placeholder}
        style={{
          ...style,
          WebkitTextSecurity: 'none' as any,
          color: stringValue.length > 0 ? 'transparent' : undefined,
        }}
        className={`${className} ${stringValue.length > 0 ? 'caret-slate-900' : ''}`}
      />
    </div>
  );
};

export default MaskedLoginInput;
