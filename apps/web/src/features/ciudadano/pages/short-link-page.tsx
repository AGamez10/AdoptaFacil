import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { shortLinkTarget } from '../../../seo/short-links';

/** /v/:slug → destino con UTM. Un slug desconocido lleva al Centro ciudadano. */
export function ShortLinkPage() {
  const { slug } = useParams();
  const [params] = useSearchParams();
  return <Navigate to={shortLinkTarget(slug, params.get('s'))} replace />;
}
