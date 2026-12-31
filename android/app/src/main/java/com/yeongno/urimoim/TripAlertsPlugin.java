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
        Intent i=getActivity().getIntent();
        boolean tapped=i!=null && TripReminders.OPEN.equals(i.getAction());
        if (tapped) i.setAction(Intent.ACTION_MAIN);
        JSObject out=new JSObject();out.put("tapped",tapped);call.resolve(out);
    }
    @Override protected void handleOnNewIntent(Intent i) {
        if (TripReminders.OPEN.equals(i.getAction())) {
            i.setAction(Intent.ACTION_MAIN);
            notifyListeners("openAlerts",new JSObject(),true);
        }
    }
}
