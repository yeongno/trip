package com.yeongno.urimoim;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public class TripMessagingService extends FirebaseMessagingService {
    @Override public void onMessageReceived(RemoteMessage message) {
        Map<String,String> d=message.getData();
        String device=TripReminders.store(this).getString("device","");
        if(device.isEmpty() || !device.equals(d.get("device")) || !"trip".equals(d.get("type"))) return;
        TripReminders.show(this,d.get("key"),d.get("title"),d.get("kind"),d.get("art"),false);
    }
}
