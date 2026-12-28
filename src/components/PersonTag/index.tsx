import Spinner from '@app/assets/spinner.svg';
import Tag from '@app/components/Common/Tag';
import { UserIcon } from '@heroicons/react/24/outline';
import type { PersonDetails } from '@server/models/Person';
import useSWR from 'swr';

const PersonTag = ({ personId }: { personId: number }) => {
  const { data, error } = useSWR<PersonDetails>(`/api/v1/person/${personId}`);

  if (!data && !error) {
    return (
      <Tag>
        <Spinner className="h-4 w-4" />
      </Tag>
    );
  }

  return <Tag iconSvg={<UserIcon />}>{data?.name ?? `#${personId}`}</Tag>;
};

export default PersonTag;
