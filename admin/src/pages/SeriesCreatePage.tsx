import { useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { seriesApi } from '../api/endpoints';
import { SeriesForm } from '../components/SeriesForm';
import { Card } from '../components/ui';

export function SeriesCreatePage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  return (
    <>
      <Link to="/series" className="back">
        ← All series
      </Link>
      <Card title="New series">
        <SeriesForm
          submitLabel="Create series"
          onSubmit={async (input) => {
            const series = await seriesApi.create(input);
            await qc.invalidateQueries({ queryKey: ['series'] });
            // Covers/banners are uploaded on the detail page once the series exists.
            navigate(`/series/${series.id}`);
          }}
        />
      </Card>
    </>
  );
}
