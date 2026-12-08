import React, { useEffect, useState } from 'react';
import api from '../../services/api';

/**
 * Whether the backend answers `GET /`, checked once when the page opens. It calls no model.
 * A healthy backend says nothing; only an unreachable one shows a banner.
 */
const ServiceStatus = () => {
  const [down, setDown] = useState(false);

  useEffect(() => {
    let live = true;
    api.health().catch(() => live && setDown(true));
    return () => {
      live = false;
    };
  }, []);

  // Nothing at all when the backend answers: an empty node would still take a gap
  // in the page's flex column and push the key panel down (the shell list measures it).
  if (!down) return null;

  return (
    <div role="status">
      <p className="banner-error">
        The translation service is unreachable, so nothing can be translated right now. Check that the backend is running, then reload the page.
      </p>
    </div>
  );
};

export default ServiceStatus;
