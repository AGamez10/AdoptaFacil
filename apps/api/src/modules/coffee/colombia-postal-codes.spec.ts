import { COLOMBIA_DEPARTMENTS } from '@adoptafacil/contracts';
import { colombiaPostalCode, normalizePlaceName } from './colombia-postal-codes';

describe('colombiaPostalCode', () => {
  it('encuentra la ciudad sin importar tildes ni mayúsculas', () => {
    expect(colombiaPostalCode('Bogotá D.C.', 'Bogotá')).toBe('110111');
    expect(colombiaPostalCode('bogota dc', 'BOGOTA D.C.')).toBe('110111');
    expect(colombiaPostalCode('Antioquia', 'medellin')).toBe('050001');
    expect(colombiaPostalCode('Valle del Cauca', 'Cali')).toBe('760001');
    expect(colombiaPostalCode('Risaralda', 'Pereira')).toBe('660001');
  });

  it('acepta un nombre corto o largo cuando solo hay un municipio que encaja', () => {
    expect(colombiaPostalCode('Cundinamarca', 'Ubaté')).toBe(
      colombiaPostalCode('Cundinamarca', 'Villa de San Diego de Ubate'),
    );
    expect(colombiaPostalCode('Nariño', 'Tumaco')).toMatch(/^52/);
  });

  it('si no reconoce la ciudad usa la capital del departamento', () => {
    expect(colombiaPostalCode('Antioquia', 'Vereda que no existe')).toBe('050001');
    expect(colombiaPostalCode('Antioquia', '')).toBe('050001');
    expect(colombiaPostalCode('Departamento falso', 'Cali')).toBeNull();
  });

  it('cubre los 33 departamentos del formulario', () => {
    for (const d of COLOMBIA_DEPARTMENTS) {
      expect(colombiaPostalCode(d, '')).toMatch(/^[0-9]{6}$/);
    }
  });

  it('normaliza nombres', () => {
    expect(normalizePlaceName('  San Andrés,  D.C. ')).toBe('san andres');
  });
});
