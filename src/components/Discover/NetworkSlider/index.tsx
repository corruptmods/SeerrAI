import CompanyCard from '@app/components/CompanyCard';
import {
  networkLogoUrl,
  parseDiscoverNetworks,
} from '@app/components/Discover/networks';
import Slider from '@app/components/Slider';
import defineMessages from '@app/utils/defineMessages';
import { useIntl } from 'react-intl';

const messages = defineMessages('components.Discover.NetworkSlider', {
  networks: 'Networks',
  emptyNetworks: 'No networks selected.',
});

interface NetworkSliderProps {
  data?: string | null;
}

const NetworkSlider = ({ data }: NetworkSliderProps) => {
  const intl = useIntl();
  const networks = parseDiscoverNetworks(data);

  return (
    <>
      <div className="slider-header">
        <div className="slider-title">
          <span>{intl.formatMessage(messages.networks)}</span>
        </div>
      </div>
      <Slider
        sliderKey="networks"
        isLoading={false}
        isEmpty={networks.length === 0}
        items={networks.map((network) => (
          <CompanyCard
            key={`network-${network.id}`}
            name={network.name}
            image={networkLogoUrl(network.logoPath)}
            url={`/discover/tv/network/${network.id}`}
          />
        ))}
        emptyMessage={intl.formatMessage(messages.emptyNetworks)}
      />
    </>
  );
};

export default NetworkSlider;
