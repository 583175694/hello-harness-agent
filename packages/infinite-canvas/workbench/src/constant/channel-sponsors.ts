export type ChannelSponsor = {
    id: string;
    name: string;
    description: string;
    baseUrl: string;
    website: string;
    logo: string;
};

// 第三方中转赞助商列表已移除。
export const channelSponsors: ChannelSponsor[] = [];
