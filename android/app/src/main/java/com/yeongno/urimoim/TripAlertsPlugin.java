package com.yeongno.urimoim;

import android.Manifest;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;
import com.google.firebase.messaging.FirebaseMessaging;

@CapacitorPlugin(name="TripAlerts", permissions={
    @Permission(alias="alerts", strings={Manifest.permission.POST_NOTIFICATIONS})
})
public class TripAlertsPlugin extends Plugin {
    private static volatile TripAlertsPlugin live;
    @Override public void load() { live=this; }
    @Override protected void handleOnResume() { TripReminders.front=true; }
    @Override protected void handleOnPause() { TripReminders.front=false; }
    @Override protected void handleOnDestroy() { if(live==this) live=null; }
    /** 앱을 쓰는 중에 대화 알림을 띄웠다. 웹이 보고 있는 방이면 clear 로 닫는다. */
    static void shown(String key) {
        TripAlertsPlugin p=live;
        if(p!=null) p.getBridge().executeOnMainThread(()->p.notifyListeners("alertShown",new JSObject().put("key",key)));
    }
    @PluginMethod public void status(PluginCall call) {
        JSObject out=new JSObject();
        out.put("granted",TripReminders.allowed(getContext()));
        call.resolve(out);
    }
    @PluginMethod public void ask(PluginCall call) {
        TripReminders.createChannel(getContext());
        if (Build.VERSION.SDK_INT>=33 && getPermissionState("alerts")!=PermissionState.GRANTED)
            requestPermissionForAlias("alerts",call,"requested");
        else status(call);
    }
    @PermissionCallback private void requested(PluginCall call) { status(call); }
    @PluginMethod public void settings(PluginCall call) {
        Intent i=new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
            .putExtra(Settings.EXTRA_APP_PACKAGE,getContext().getPackageName());
        try { getActivity().startActivity(i); call.resolve(); }
        catch (Exception e) { call.reject("settings unavailable"); }
    }
    @PluginMethod public void registration(PluginCall call) {
        if(!TripReminders.allowed(getContext())) { call.reject("permission"); return; }
        FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task->{
            if(!task.isSuccessful()) { call.reject("registration unavailable");return; }
            JSObject out=new JSObject();
            out.put("token",task.getResult());call.resolve(out);
        });
    }
    @PluginMethod public void sync(PluginCall call) {
        TripReminders.update(getContext(),call.getString("device",""),call.getArray("jobs",new JSArray()),call.getObject("photos",new JSObject()),
            call.getBoolean("quiet",false),call.getInt("from",1320),call.getInt("to",480),call.getBoolean("preview",false),call.getLong("pause",0L));
        call.resolve();
    }
    @PluginMethod public void test(PluginCall call) {
        if(!TripReminders.allowed(getContext())) { call.reject("permission");return; }
        TripReminders.show(getContext(),"test","","","",true);
        call.resolve();
    }
    @PluginMethod public void opened(PluginCall call) {
        String key=TripReminders.takeTap(getActivity().getIntent());
        call.resolve(new JSObject().put("tapped",key!=null).put("key",key==null ? "" : key));
    }
    @PluginMethod public void clear(PluginCall call) {
        String key=call.getString("key","");
        if(!key.isEmpty()) TripReminders.close(getContext(),key);
        call.resolve();
    }
    @Override protected void handleOnNewIntent(Intent i) {
        String key=TripReminders.takeTap(i);
        if(key!=null) notifyListeners("openAlerts",new JSObject().put("key",key),true);
    }
}
